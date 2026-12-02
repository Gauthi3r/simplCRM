/**
 * The Firestore adapter for the MCP authorization server's records.
 *
 * Four top-level collections, server-only like every other CRM collection
 * (the rules in `firestore.rules.example` deny them outright; the Admin SDK
 * bypasses that):
 *
 * - `crmMcpClients/{clientId}`: registered clients.
 * - `crmMcpAuthRequests/{requestId}`: consent requests and their codes.
 * - `crmMcpGrants/{grantId}`: what the operator approved, and its revocation.
 * - `crmMcpTokens/{sha256}`: access and refresh tokens, keyed by digest.
 *
 * None of them holds customer data: the only person they describe is the
 * operator, which is why customer erasure has nothing to delete here.
 * `expiresAt` on every record is a Timestamp so a Firestore TTL policy can
 * clean them up (`firestore.indexes.json`, `docs/setup.md`). Nothing depends
 * on the deletion: every check compares the dates itself.
 *
 * The three queries (recent capped registrations by `cappedAt`, unrevoked
 * grants, a grant's tokens) each filter on one field, so they ride
 * Firestore's automatic single-field indexes and need no composite index.
 *
 * Reads decode strictly. A document that does not have the shape this code
 * wrote reads as absent, so a hand edit in the console fails closed at the
 * gate instead of reaching it half-formed. Firestore is resolved inside each
 * call, so importing this module never needs an initialized app.
 */

import {
  getFirestore,
  Timestamp,
  type DocumentReference,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";

import type {
  McpAuthRequestRecord,
  McpAuthRequestStatus,
  McpClientRecord,
  McpGrantRecord,
  McpOAuthReads,
  McpOAuthStore,
  McpOAuthTransaction,
  McpRevokedReason,
  McpTokenEndpointAuthMethod,
  McpTokenRecord,
} from "./mcp-oauth";

export const CRM_MCP_COLLECTIONS = {
  clients: "crmMcpClients",
  authRequests: "crmMcpAuthRequests",
  grants: "crmMcpGrants",
  tokens: "crmMcpTokens",
} as const;

// ---------- decoding ----------

type Fields = Record<string, unknown>;

function fieldsOf(data: unknown): Fields | null {
  return typeof data === "object" && data !== null && !Array.isArray(data)
    ? (data as Fields)
    : null;
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function stringOrNull(value: unknown): string | null | undefined {
  if (value === null) {
    return null;
  }
  return isString(value) ? value : undefined;
}

function dateOf(value: unknown): Date | undefined {
  return value instanceof Timestamp ? value.toDate() : undefined;
}

function dateOrNull(value: unknown): Date | null | undefined {
  return value === null ? null : dateOf(value);
}

function datesOf(value: unknown): Date[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const dates = value.map(dateOf);
  return dates.every((date): date is Date => date !== undefined) ? dates : undefined;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return allowed.find((entry) => entry === value);
}

/** True when none of the decoded values came back `undefined`. */
function complete(values: Record<string, unknown>): boolean {
  return Object.values(values).every((value) => value !== undefined);
}

const AUTH_METHODS: readonly McpTokenEndpointAuthMethod[] = [
  "none",
  "client_secret_post",
  "client_secret_basic",
];
const REQUEST_STATUSES: readonly McpAuthRequestStatus[] = ["pending", "approved", "denied", "used"];
const REVOKED_REASONS: readonly McpRevokedReason[] = ["code_replayed", "refresh_reused", "operator_revoked"];

export function decodeClient(data: unknown): McpClientRecord | null {
  const fields = fieldsOf(data);
  if (fields === null) {
    return null;
  }
  const redirectUris = fields.redirectUris;
  const record = {
    clientName: stringOrNull(fields.clientName),
    redirectUris:
      Array.isArray(redirectUris) && redirectUris.every(isString) ? [...redirectUris] : undefined,
    tokenEndpointAuthMethod: oneOf(fields.tokenEndpointAuthMethod, AUTH_METHODS),
    clientSecretHash: stringOrNull(fields.clientSecretHash),
    createdAt: dateOf(fields.createdAt),
    grantedAt: dateOrNull(fields.grantedAt),
    expiresAt: dateOf(fields.expiresAt),
    cappedAt: dateOrNull(fields.cappedAt),
    openRequestExpiries: datesOf(fields.openRequestExpiries),
  };
  if (!complete(record)) {
    return null;
  }
  // A public client with a secret, or a confidential one without, is not a
  // shape this code writes.
  if ((record.tokenEndpointAuthMethod === "none") !== (record.clientSecretHash === null)) {
    return null;
  }
  return record as McpClientRecord;
}

export function decodeAuthRequest(data: unknown): McpAuthRequestRecord | null {
  const fields = fieldsOf(data);
  if (fields === null) {
    return null;
  }
  const record = {
    clientId: isString(fields.clientId) ? fields.clientId : undefined,
    redirectUri: isString(fields.redirectUri) ? fields.redirectUri : undefined,
    codeChallenge: isString(fields.codeChallenge) ? fields.codeChallenge : undefined,
    state: stringOrNull(fields.state),
    scope: isString(fields.scope) ? fields.scope : undefined,
    resource: isString(fields.resource) ? fields.resource : undefined,
    createdAt: dateOf(fields.createdAt),
    expiresAt: dateOf(fields.expiresAt),
    status: oneOf(fields.status, REQUEST_STATUSES),
    codeHash: stringOrNull(fields.codeHash),
    codeExpiresAt: dateOrNull(fields.codeExpiresAt),
    approvedByUid: stringOrNull(fields.approvedByUid),
    decidedAt: dateOrNull(fields.decidedAt),
    grantId: stringOrNull(fields.grantId),
  };
  return complete(record) ? (record as McpAuthRequestRecord) : null;
}

export function decodeGrant(data: unknown): McpGrantRecord | null {
  const fields = fieldsOf(data);
  if (fields === null) {
    return null;
  }
  const record = {
    clientId: isString(fields.clientId) ? fields.clientId : undefined,
    uid: isString(fields.uid) ? fields.uid : undefined,
    scope: isString(fields.scope) ? fields.scope : undefined,
    resource: isString(fields.resource) ? fields.resource : undefined,
    createdAt: dateOf(fields.createdAt),
    refreshedAt: dateOrNull(fields.refreshedAt),
    expiresAt: dateOf(fields.expiresAt),
    revokedAt: dateOrNull(fields.revokedAt),
    revokedReason:
      fields.revokedReason === null ? null : oneOf(fields.revokedReason, REVOKED_REASONS),
  };
  return complete(record) ? (record as McpGrantRecord) : null;
}

export function decodeToken(data: unknown): McpTokenRecord | null {
  const fields = fieldsOf(data);
  if (fields === null) {
    return null;
  }
  const record = {
    kind: oneOf(fields.kind, ["access", "refresh"] as const),
    grantId: isString(fields.grantId) ? fields.grantId : undefined,
    clientId: isString(fields.clientId) ? fields.clientId : undefined,
    createdAt: dateOf(fields.createdAt),
    expiresAt: dateOf(fields.expiresAt),
    rotatedAt: dateOrNull(fields.rotatedAt),
  };
  return complete(record) ? (record as McpTokenRecord) : null;
}

/** Every `Date`, alone or in an array, becomes a `Timestamp`; nothing else is touched. */
export function encodeRecord(record: object): Record<string, unknown> {
  const encode = (value: unknown): unknown => (value instanceof Date ? Timestamp.fromDate(value) : value);
  const encoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    encoded[key] = Array.isArray(value) ? value.map(encode) : encode(value);
  }
  return encoded;
}

// ---------- the adapter ----------

type Refs = {
  client(id: string): DocumentReference;
  authRequest(id: string): DocumentReference;
  grant(id: string): DocumentReference;
  token(hash: string): DocumentReference;
};

function refsFor(db: Firestore): Refs {
  return {
    client: (id) => db.collection(CRM_MCP_COLLECTIONS.clients).doc(id),
    authRequest: (id) => db.collection(CRM_MCP_COLLECTIONS.authRequests).doc(id),
    grant: (id) => db.collection(CRM_MCP_COLLECTIONS.grants).doc(id),
    token: (hash) => db.collection(CRM_MCP_COLLECTIONS.tokens).doc(hash),
  };
}

function readsWith(
  refs: Refs,
  get: (ref: DocumentReference) => Promise<{ exists: boolean; data(): unknown }>,
): McpOAuthReads {
  async function read<T>(ref: DocumentReference, decode: (data: unknown) => T | null) {
    const snapshot = await get(ref);
    return snapshot.exists ? decode(snapshot.data()) : null;
  }
  return {
    getClient: (id) => read(refs.client(id), decodeClient),
    getAuthRequest: (id) => read(refs.authRequest(id), decodeAuthRequest),
    getGrant: (id) => read(refs.grant(id), decodeGrant),
    getToken: (hash) => read(refs.token(hash), decodeToken),
  };
}

export function createProductionMcpOAuthStore(): McpOAuthStore {
  return {
    reads() {
      const refs = refsFor(getFirestore());
      return readsWith(refs, (ref) => ref.get());
    },

    transaction(operation) {
      const db = getFirestore();
      const refs = refsFor(db);
      return db.runTransaction((firestoreTransaction: Transaction) => {
        // Every write is a full replace (`merge: false` is `set`'s default),
        // because each record is always written whole by `./mcp-oauth`.
        const transaction: McpOAuthTransaction = {
          ...readsWith(refs, (ref) => firestoreTransaction.get(ref)),
          setClient: (id, record) => {
            firestoreTransaction.set(refs.client(id), encodeRecord(record));
          },
          setAuthRequest: (id, record) => {
            firestoreTransaction.set(refs.authRequest(id), encodeRecord(record));
          },
          setGrant: (id, record) => {
            firestoreTransaction.set(refs.grant(id), encodeRecord(record));
          },
          setToken: (hash, record) => {
            firestoreTransaction.set(refs.token(hash), encodeRecord(record));
          },
        };
        return operation(transaction);
      });
    },

    async recentRegistrations(since, limit) {
      const snapshot = await getFirestore()
        .collection(CRM_MCP_COLLECTIONS.clients)
        // Exempt clients hold null here, which a range filter never matches.
        .where("cappedAt", ">=", Timestamp.fromDate(since))
        .select("grantedAt")
        .limit(limit)
        .get();
      return {
        registered: snapshot.size,
        unapproved: snapshot.docs.filter((document) => !(document.get("grantedAt") instanceof Timestamp)).length,
      };
    },

    async listUnrevokedGrants(limit) {
      const snapshot = await getFirestore()
        .collection(CRM_MCP_COLLECTIONS.grants)
        .where("revokedAt", "==", null)
        .limit(limit)
        .get();
      return snapshot.docs.flatMap((document) => {
        const grant = decodeGrant(document.data());
        return grant === null ? [] : [{ grantId: document.id, grant }];
      });
    },

    async deleteTokensOfGrant(grantId) {
      const db = getFirestore();
      const references = await db
        .collection(CRM_MCP_COLLECTIONS.tokens)
        .where("grantId", "==", grantId)
        .select()
        .get();
      const writer = db.bulkWriter();
      for (const document of references.docs) {
        void writer.delete(document.ref);
      }
      await writer.close();
      return references.size;
    },
  };
}

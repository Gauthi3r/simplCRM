/**
 * The Firestore adapter's encoding, without Firestore.
 *
 * Every record `./mcp-oauth` writes must read back as itself, and anything
 * else must read back as absent: a half-formed grant or token reaching
 * `verifyMcpAccessToken` is the failure this protects against, and "absent"
 * is what makes the gate fail closed.
 *
 *   cd functions && npm run build && node --test lib/crm/mcp-store.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Timestamp } from "firebase-admin/firestore";

import type {
  McpAuthRequestRecord,
  McpClientRecord,
  McpGrantRecord,
  McpTokenRecord,
} from "./mcp-oauth";
import {
  decodeAuthRequest,
  decodeClient,
  decodeGrant,
  decodeToken,
  encodeRecord,
} from "./mcp-store";

const AT = new Date("2026-09-25T09:00:00.000Z");
const LATER = new Date("2026-09-25T10:00:00.000Z");

const CLIENT: McpClientRecord = {
  clientName: "Claude",
  redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
  tokenEndpointAuthMethod: "client_secret_basic",
  clientSecretHash: "a".repeat(64),
  createdAt: AT,
  grantedAt: AT,
  expiresAt: LATER,
  cappedAt: AT,
  openRequestExpiries: [LATER],
};

const REQUEST: McpAuthRequestRecord = {
  clientId: "c".repeat(43),
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  codeChallenge: "x".repeat(43),
  state: null,
  scope: "crm",
  resource: "https://crm.example.com/mcp",
  createdAt: AT,
  expiresAt: LATER,
  status: "approved",
  codeHash: "b".repeat(64),
  codeExpiresAt: LATER,
  approvedByUid: "operator-uid",
  decidedAt: AT,
  grantId: null,
};

const GRANT: McpGrantRecord = {
  clientId: "c".repeat(43),
  uid: "operator-uid",
  scope: "crm",
  resource: "https://crm.example.com/mcp",
  createdAt: AT,
  refreshedAt: null,
  expiresAt: LATER,
  revokedAt: LATER,
  revokedReason: "refresh_reused",
};

const TOKEN: McpTokenRecord = {
  kind: "refresh",
  grantId: "g".repeat(43),
  clientId: "c".repeat(43),
  createdAt: AT,
  expiresAt: LATER,
  rotatedAt: null,
};

describe("encoding", () => {
  it("stores every date as a Timestamp, so TTL policies can act on expiresAt", () => {
    const encoded = encodeRecord(TOKEN);
    assert.ok(encoded.expiresAt instanceof Timestamp);
    assert.ok(encoded.createdAt instanceof Timestamp);
    assert.equal(encoded.rotatedAt, null);
    assert.equal(encoded.kind, "refresh");
  });

  it("round-trips every record kind", () => {
    assert.deepEqual(decodeClient(encodeRecord(CLIENT)), CLIENT);
    assert.deepEqual(decodeAuthRequest(encodeRecord(REQUEST)), REQUEST);
    assert.deepEqual(decodeGrant(encodeRecord(GRANT)), GRANT);
    assert.deepEqual(decodeToken(encodeRecord(TOKEN)), TOKEN);
  });
});

describe("decoding fails closed", () => {
  it("reads a non-object as absent", () => {
    for (const data of [null, undefined, "x", 1, [encodeRecord(TOKEN)]]) {
      assert.equal(decodeToken(data), null);
      assert.equal(decodeGrant(data), null);
      assert.equal(decodeClient(data), null);
      assert.equal(decodeAuthRequest(data), null);
    }
  });

  it("reads a record missing any field as absent", () => {
    const cases: Array<[Record<string, unknown>, (data: unknown) => unknown]> = [
      [encodeRecord(CLIENT), decodeClient],
      [encodeRecord(REQUEST), decodeAuthRequest],
      [encodeRecord(GRANT), decodeGrant],
      [encodeRecord(TOKEN), decodeToken],
    ];
    for (const [encoded, decode] of cases) {
      for (const key of Object.keys(encoded)) {
        const partial = { ...encoded };
        delete partial[key];
        assert.equal(decode(partial), null, `missing ${key}`);
      }
    }
  });

  it("reads a hand-edited value of the wrong shape as absent", () => {
    const cases: Array<[unknown, unknown]> = [
      [decodeToken({ ...encodeRecord(TOKEN), kind: "admin" }), null],
      [decodeToken({ ...encodeRecord(TOKEN), expiresAt: LATER.toISOString() }), null],
      [decodeToken({ ...encodeRecord(TOKEN), expiresAt: LATER.getTime() }), null],
      [decodeGrant({ ...encodeRecord(GRANT), revokedAt: false }), null],
      [decodeGrant({ ...encodeRecord(GRANT), revokedReason: "because" }), null],
      [decodeGrant({ ...encodeRecord(GRANT), uid: "" }), null],
      [decodeAuthRequest({ ...encodeRecord(REQUEST), status: "APPROVED" }), null],
      [decodeClient({ ...encodeRecord(CLIENT), redirectUris: "https://claude.ai" }), null],
      [decodeClient({ ...encodeRecord(CLIENT), redirectUris: [7] }), null],
      [decodeClient({ ...encodeRecord(CLIENT), tokenEndpointAuthMethod: "none" }), null],
      [decodeClient({ ...encodeRecord(CLIENT), clientSecretHash: null }), null],
      [decodeClient({ ...encodeRecord(CLIENT), openRequestExpiries: ["soon"] }), null],
    ];
    for (const [actual, expected] of cases) {
      assert.equal(actual, expected);
    }
  });

  it("accepts a public client with no secret", () => {
    const publicClient: McpClientRecord = {
      ...CLIENT,
      tokenEndpointAuthMethod: "none",
      clientSecretHash: null,
    };
    assert.deepEqual(decodeClient(encodeRecord(publicClient)), publicClient);
  });
});

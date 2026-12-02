/**
 * The OAuth 2.1 authorization server in front of the CRM's MCP endpoint.
 *
 * An MCP client (Claude, Claude Code, Cursor, or any other client that speaks
 * MCP's OAuth profile) registers here, sends the operator through a consent
 * screen, and leaves with an access token it presents to `/mcp`. Nothing in this file decides who may
 * read the CRM. The consent step is an operation on `crmPortalApi`, so Approve
 * only works behind the same `assertCrmAdmin` gate the portal uses, and every
 * MCP request re-runs that gate against the live Auth record
 * (`verifyMcpAccessToken`). A token is a pointer to a grant the operator made,
 * never a credential of its own: taking the `crmAdmin` claim away cuts every
 * connected client off on its next request.
 *
 * Four rules carry the weight, and the tests hold each one:
 *
 * - **Redirect addresses are an allowlist in code.** Exact callbacks for
 *   Claude and Cursor, any the configuration adds
 *   (`config.mcp.extraRedirectUris`), plus loopback. Registration is
 *   open to anyone by design (RFC 7591), so without the allowlist the consent
 *   screen would be the only thing between a phishing link and an attacker's
 *   server receiving a code. Canonical form only, for the same reason as
 *   `dueAt`: the stored string is the string compared and redirected to.
 * - **Every secret is stored hashed.** Client secrets, codes, access and
 *   refresh tokens are SHA-256 digests at rest, so a read of these collections
 *   yields nothing that can be replayed.
 * - **Codes are single use, and a replay revokes what the code produced.** Any
 *   failed exchange after the code's secret matched burns it too, so an
 *   intercepted code cannot be retried with guessed verifiers.
 * - **Refresh tokens rotate, and a rotated one presented again revokes the
 *   grant** (OAuth 2.1 §4.3.1). Only a replay inside a short grace window is
 *   let off, because two refreshes racing from one client is ordinary.
 *
 * Every record expires (`expiresAt`, a Firestore TTL field): a request in ten
 * minutes, a token with its lifetime, a grant thirty days after its last
 * use, and a client with its last grant, or a day after registering if it
 * never got one. Registration is open but capped: past
 * `MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR` clients that never got a grant,
 * it is refused for a while, so an anonymous caller cannot fill the
 * collection. A client whose every address is a built-in callback (Claude's
 * or Cursor's) is exempt, so a flood of other registrations can never lock
 * the operator out of connecting Claude or Cursor; such a client can only
 * ever hand a code to those services, after the operator approves. Each
 * client may hold `MAX_OPEN_REQUESTS_PER_CLIENT` open authorisation requests. The operator lists and revokes connections from the web app
 * (`listMcpConnections`, `revokeMcpConnection`), never from an MCP tool.
 *
 * Like the rest of `./crm`, the module reads no clock and holds no state: `now`
 * and the store arrive as arguments, and the store is an interface with a
 * Firestore adapter in `./mcp-store` and an in-memory one for tests.
 */

import { Buffer } from "node:buffer";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { URL } from "node:url";
import { HttpsError } from "firebase-functions/v2/https";

import type {
  CrmMcpConnectionsView,
  CrmMcpConnectionView,
  CrmMcpDecisionView,
  CrmMcpRevokeView,
} from "./api-types";
import { assertCrmAdmin } from "./auth";
import { hasControlCharacter, hasInvisibleOrBidiCharacter } from "./text";

/** The one scope. Every grant can do exactly what the tool catalogue offers. */
export const CRM_MCP_SCOPE = "crm";

const ACCESS_TOKEN_TTL_SECONDS = 3600;
const REFRESH_TOKEN_TTL_MS = 30 * 86_400_000;
const AUTH_REQUEST_TTL_MS = 10 * 60_000;
const AUTH_CODE_TTL_MS = 2 * 60_000;
/** How long a grant, and its client, outlive their last use: the refresh token's lifetime. */
const GRANT_TTL_MS = REFRESH_TOKEN_TTL_MS;
/** How long a client that never got a grant is kept. */
const UNUSED_CLIENT_TTL_MS = 86_400_000;

/**
 * The registration cap. A connection needs one registration and an
 * approval within minutes, so twenty clients in an hour that nobody approved
 * is not an operator connecting agents. Past it, registration is refused
 * until the hour has rolled on. `REGISTRATION_SCAN_LIMIT` bounds the read:
 * that many registrations in an hour is refused outright.
 */
export const MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR = 20;
const REGISTRATION_WINDOW_MS = 3_600_000;
const REGISTRATION_SCAN_LIMIT = 200;

/**
 * The most authorisation requests one client may have open at once. Each
 * request is a stored document, so without a cap one registered client could
 * make the server write without limit by calling `/oauth/authorize` in a loop.
 * A real client opens one at a time.
 */
export const MAX_OPEN_REQUESTS_PER_CLIENT = 5;

/** The most connections the web app lists. */
export const MCP_CONNECTION_LIST_LIMIT = 100;

/**
 * How long after a rotation the old refresh token may reappear without
 * revoking the grant. A client that refreshes from two requests at once sends
 * the same token twice within milliseconds; an attacker replaying a stolen one
 * does not get to choose that timing. Either way the late copy is refused.
 */
const REFRESH_REUSE_GRACE_MS = 30_000;

/**
 * Prefixes make a leaked token recognisable in a log or a paste, and let a
 * refresh token presented as a bearer token fail on shape rather than lookup.
 */
const ACCESS_TOKEN_PREFIX = "sca_";
const REFRESH_TOKEN_PREFIX = "scr_";

/** 32 random bytes, base64url, no padding: every id and secret minted here. */
const OPAQUE_VALUE = /^[A-Za-z0-9_-]{43}$/;
const ACCESS_TOKEN = /^sca_[A-Za-z0-9_-]{43}$/;
const REFRESH_TOKEN = /^scr_[A-Za-z0-9_-]{43}$/;
const AUTHORIZATION_CODE = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;
/** A base64url SHA-256 digest, which is what S256 always produces. */
const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636 §4.1. */
const CODE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

// ---------- endpoints ----------

export type McpEndpoints = {
  issuer: string;
  resource: string;
  resourceMetadata: string;
  authorization: string;
  token: string;
  registration: string;
  consent: string;
};

/**
 * Every public address, from the one origin the web app is served on
 * (`config.mcp.origin`). It is in code for the reason the operator list is:
 * it decides where codes and tokens are minted for. Changing it means every
 * connected client connects again, because tokens name the old resource.
 *
 * The issuer has no path on purpose. RFC 8414 discovery for an issuer with a
 * path looks at the host root, which on Hosting is ours but on a function URL
 * is not, and clients disagree about the fallbacks.
 */
export function mcpEndpoints(origin: string): McpEndpoints {
  return {
    issuer: origin,
    resource: `${origin}/mcp`,
    resourceMetadata: `${origin}/.well-known/oauth-protected-resource/mcp`,
    authorization: `${origin}/oauth/authorize`,
    token: `${origin}/oauth/token`,
    registration: `${origin}/oauth/register`,
    consent: `${origin}/connect`,
  };
}

/** RFC 9728. */
export function protectedResourceMetadata(endpoints: McpEndpoints, resourceName: string): Record<string, unknown> {
  return {
    resource: endpoints.resource,
    authorization_servers: [endpoints.issuer],
    scopes_supported: [CRM_MCP_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: resourceName,
  };
}

/** RFC 8414. Advertises exactly what `exchangeMcpToken` implements. */
export function authorizationServerMetadata(endpoints: McpEndpoints): Record<string, unknown> {
  return {
    issuer: endpoints.issuer,
    authorization_endpoint: endpoints.authorization,
    token_endpoint: endpoints.token,
    registration_endpoint: endpoints.registration,
    scopes_supported: [CRM_MCP_SCOPE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [...TOKEN_ENDPOINT_AUTH_METHODS],
    code_challenge_methods_supported: ["S256"],
  };
}

// ---------- errors ----------

/**
 * An OAuth error response (RFC 6749 §5.2), raised on purpose.
 *
 * The description is written for the person reading a client's error screen.
 * It never names a stored value, and every way of failing to prove you are a
 * client reads the same, for the same reason `auth.ts` has one message.
 */
export class McpOAuthError extends Error {
  constructor(
    readonly status: 400 | 401 | 429,
    readonly code: string,
    readonly description: string,
  ) {
    super(description);
    this.name = "McpOAuthError";
  }

  body(): { error: string; error_description: string } {
    return { error: this.code, error_description: this.description };
  }
}

function invalidRequest(description: string): McpOAuthError {
  return new McpOAuthError(400, "invalid_request", description);
}

function invalidGrant(description: string): McpOAuthError {
  return new McpOAuthError(400, "invalid_grant", description);
}

const CLIENT_NOT_AUTHENTICATED = "Client authentication failed.";

function invalidClient(): McpOAuthError {
  return new McpOAuthError(401, "invalid_client", CLIENT_NOT_AUTHENTICATED);
}

// ---------- stored records ----------

const TOKEN_ENDPOINT_AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"] as const;
export type McpTokenEndpointAuthMethod = (typeof TOKEN_ENDPOINT_AUTH_METHODS)[number];

export type McpClientRecord = {
  clientName: string | null;
  redirectUris: string[];
  tokenEndpointAuthMethod: McpTokenEndpointAuthMethod;
  /** Null exactly when the method is `none`. */
  clientSecretHash: string | null;
  createdAt: Date;
  /** When the client was last given a grant, or null if it never was. */
  grantedAt: Date | null;
  /** The TTL field: a day after registering, then the expiry of its latest grant. */
  expiresAt: Date;
  /**
   * When the registration counts towards the hourly cap: its time of
   * registration, or null for a client exempt from the cap because every
   * address it registered is a built-in callback.
   */
  cappedAt: Date | null;
  /**
   * When each authorisation request this client started in the last ten
   * minutes expires. Kept on the client so the per-client cap is one read in
   * the same transaction, with no query.
   */
  openRequestExpiries: Date[];
};

export type McpAuthRequestStatus = "pending" | "approved" | "denied" | "used";

export type McpAuthRequestRecord = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  scope: string;
  resource: string;
  createdAt: Date;
  /** When an undecided request stops being answerable. Also the TTL field. */
  expiresAt: Date;
  status: McpAuthRequestStatus;
  codeHash: string | null;
  codeExpiresAt: Date | null;
  approvedByUid: string | null;
  decidedAt: Date | null;
  /** The grant a successful exchange created, so a replay can revoke it. */
  grantId: string | null;
};

export type McpGrantRecord = {
  clientId: string;
  uid: string;
  scope: string;
  resource: string;
  createdAt: Date;
  refreshedAt: Date | null;
  /** The TTL field: thirty days after the grant was made or last refreshed. */
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: McpRevokedReason | null;
};

export type McpRevokedReason = "code_replayed" | "refresh_reused" | "operator_revoked";

export type McpTokenRecord = {
  kind: "access" | "refresh";
  grantId: string;
  clientId: string;
  createdAt: Date;
  /** Also the TTL field, so expired tokens clean themselves up. */
  expiresAt: Date;
  /** Refresh tokens only: set when this token was exchanged for a new pair. */
  rotatedAt: Date | null;
};

export type McpOAuthReads = {
  getClient(clientId: string): Promise<McpClientRecord | null>;
  getAuthRequest(requestId: string): Promise<McpAuthRequestRecord | null>;
  getGrant(grantId: string): Promise<McpGrantRecord | null>;
  getToken(tokenHash: string): Promise<McpTokenRecord | null>;
};

/**
 * A transaction in Firestore's terms: every read before the first write, and
 * nothing committed unless the callback returns. Failures that must still
 * write (revoking a grant on replay) are therefore *returned* from the
 * callback and thrown after it, never thrown inside it.
 */
export type McpOAuthTransaction = McpOAuthReads & {
  setClient(clientId: string, record: McpClientRecord): void;
  setAuthRequest(requestId: string, record: McpAuthRequestRecord): void;
  setGrant(grantId: string, record: McpGrantRecord): void;
  setToken(tokenHash: string, record: McpTokenRecord): void;
};

export type McpOAuthStore = {
  /** Plain reads, for the paths that decide without writing. */
  reads(): McpOAuthReads;
  transaction<T>(operation: (transaction: McpOAuthTransaction) => Promise<T>): Promise<T>;
  /**
   * Clients that count towards the registration cap (`cappedAt` set) and
   * registered at or after `since`, at most `limit`: how many, and how many
   * of those never got a grant.
   */
  recentRegistrations(since: Date, limit: number): Promise<{ registered: number; unapproved: number }>;
  /** Grants not revoked, at most `limit`, in no promised order. */
  listUnrevokedGrants(limit: number): Promise<Array<{ grantId: string; grant: McpGrantRecord }>>;
  /** Delete every access and refresh token of a grant. Resolves how many went. */
  deleteTokensOfGrant(grantId: string): Promise<number>;
};

// ---------- small pure helpers ----------

function randomValue(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSecret(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time comparison of two hex digests. */
function sameDigest(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === 32 && b.length === 32 && timingSafeEqual(a, b);
}

/** RFC 7636 S256: base64url(SHA-256(verifier)), no padding. */
export function s256(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Query and form parameters as single strings, or null.
 *
 * RFC 6749 §3.1 forbids repeating a parameter, and a repeated one arrives from
 * the framework as an array; a bracketed one (`a[b]=c`) as an object. Either
 * means the request is not what it looks like, so neither is read at all.
 */
function singleValuedParams(input: unknown): Record<string, string> | null {
  if (input === undefined || input === null) {
    return {};
  }
  if (!isPlainRecord(input)) {
    return null;
  }
  const params: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(input)) {
    // Absent, not malformed. The framework never produces one; callers that
    // assemble a request in code do.
    if (value === undefined) {
      continue;
    }
    if (typeof value !== "string") {
      return null;
    }
    params[key] = value;
  }
  return params;
}

// ---------- redirect addresses ----------

/**
 * Where an authorisation code may be sent without any configuration, and
 * whose callback each one is. Exact strings, not hosts: an open redirect
 * anywhere else on the same site would otherwise be a way to forward the
 * code on. If a client moves its callback, connecting fails loudly here,
 * naming the refused address, rather than quietly sending codes somewhere
 * new. Other clients, and any app's own scheme, are added with
 * `config.mcp.extraRedirectUris`.
 *
 * Each entry is the one its maker publishes for MCP servers. The desktop
 * apps of both use loopback, allowed below.
 */
export const DEFAULT_REDIRECT_URIS: ReadonlyMap<string, "claude" | "cursor"> = new Map([
  // Claude on the web, desktop and mobile
  // (https://claude.com/docs/connectors/building/authentication).
  ["https://claude.ai/api/mcp/auth_callback", "claude"],
  // Cursor's web and cloud agents (https://cursor.com/docs/context/mcp,
  // "Static redirect URL").
  ["https://www.cursor.com/agents/mcp/oauth/callback", "cursor"],
]);

/**
 * Who a redirect address belongs to, for the consent screen: one of the
 * built-in callbacks, a loopback port on the approving machine, or an
 * address the configuration added. Only called on an address that passed
 * `isAllowedRedirectUri`.
 */
export type McpRedirectKind = "claude" | "cursor" | "loopback" | "configured";

/**
 * Loopback, for a desktop client listening on a port it chose (RFC 8252 §7.3).
 * A code sent here only reaches a process on the machine whose browser just
 * approved it.
 */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

const MAX_REDIRECT_URI_LENGTH = 512;

/**
 * Whether a registered or requested redirect address is allowed.
 *
 * Checked in this order, and each check is here because a real payload gets
 * past the ones after it:
 *
 * - Control characters before parsing. The URL parser silently deletes tabs
 *   and newlines, so `http://local\nhost/` would otherwise parse clean.
 * - No fragment, even an empty one: a redirect cannot carry one (RFC 6749
 *   §3.1.2) and `#` is where an appended code would be lost or hidden.
 * - Canonical form. `http://LOCALHOST/`, `http://127.1/` and a `%2e%2e`
 *   segment all parse to something allowed while reading as something else.
 * - No userinfo: `https://claude.ai@evil.example/` is evil.example.
 */
export function isAllowedRedirectUri(raw: unknown, extraRedirectUris: readonly string[] = []): raw is string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_REDIRECT_URI_LENGTH) {
    return false;
  }
  if (hasControlCharacter(raw) || raw.includes("#") || raw.includes("\\")) {
    return false;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (url.href !== raw || url.username !== "" || url.password !== "") {
    return false;
  }
  if (DEFAULT_REDIRECT_URIS.has(raw) || extraRedirectUris.includes(raw)) {
    return true;
  }
  return isLoopback(url);
}

function isLoopback(url: URL): boolean {
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

export function redirectKind(redirectUri: string, extraRedirectUris: readonly string[] = []): McpRedirectKind {
  const builtIn = DEFAULT_REDIRECT_URIS.get(redirectUri);
  if (builtIn !== undefined) {
    return builtIn;
  }
  if (extraRedirectUris.includes(redirectUri)) {
    return "configured";
  }
  return isLoopback(new URL(redirectUri)) ? "loopback" : "configured";
}

// ---------- registration (RFC 7591) ----------

const MAX_REDIRECT_URIS = 5;
const MAX_CLIENT_NAME_LENGTH = 100;
const ALLOWED_GRANT_TYPES: ReadonlySet<string> = new Set(["authorization_code", "refresh_token"]);

export type McpClientRegistration = {
  clientName: string | null;
  redirectUris: string[];
  tokenEndpointAuthMethod: McpTokenEndpointAuthMethod;
};

function invalidMetadata(description: string): McpOAuthError {
  return new McpOAuthError(400, "invalid_client_metadata", description);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/**
 * The fields of a registration this server acts on.
 *
 * Unknown metadata is ignored rather than refused, unlike the portal's own
 * requests, because RFC 7591 §2 requires it: clients send logo and policy
 * addresses as a matter of course. Ignored means not stored, too.
 */
export function parseClientRegistration(
  body: unknown,
  extraRedirectUris: readonly string[] = [],
): McpClientRegistration {
  if (!isPlainRecord(body)) {
    throw invalidMetadata("The registration must be a JSON object.");
  }

  const uris = body.redirect_uris;
  if (!isStringArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECT_URIS) {
    throw new McpOAuthError(
      400,
      "invalid_redirect_uri",
      `redirect_uris must list between 1 and ${MAX_REDIRECT_URIS} addresses.`,
    );
  }
  for (const uri of uris) {
    if (!isAllowedRedirectUri(uri, extraRedirectUris)) {
      // The refused address is named so a client that is not on the list yet
      // says, on its own error screen, exactly what would have to be added.
      // It is the client's own input, trimmed to one short line.
      throw new McpOAuthError(
        400,
        "invalid_redirect_uri",
        `This server only returns to an approved app's callback or to a loopback address. Refused: ${printable(uri)}. ` +
          "The CRM's owner can allow it in mcp.extraRedirectUris.",
      );
    }
  }

  const method = body.token_endpoint_auth_method ?? "client_secret_basic";
  const tokenEndpointAuthMethod = TOKEN_ENDPOINT_AUTH_METHODS.find((entry) => entry === method);
  if (tokenEndpointAuthMethod === undefined) {
    throw invalidMetadata(
      `token_endpoint_auth_method must be one of: ${TOKEN_ENDPOINT_AUTH_METHODS.join(", ")}`,
    );
  }

  const grantTypes = body.grant_types;
  if (grantTypes !== undefined) {
    if (
      !isStringArray(grantTypes) ||
      !grantTypes.includes("authorization_code") ||
      grantTypes.some((grant) => !ALLOWED_GRANT_TYPES.has(grant))
    ) {
      throw invalidMetadata("grant_types may only be authorization_code and refresh_token.");
    }
  }

  const responseTypes = body.response_types;
  if (responseTypes !== undefined) {
    if (!isStringArray(responseTypes) || responseTypes.some((type) => type !== "code")) {
      throw invalidMetadata("response_types may only be code.");
    }
  }

  return {
    clientName: parseClientName(body.client_name),
    redirectUris: Array.from(new Set(uris)),
    tokenEndpointAuthMethod,
  };
}

/** A client-supplied value, safe to echo in one line of an error. */
function printable(value: string): string {
  const oneLine = Array.from(value)
    .filter((character) => !hasControlCharacter(character))
    .join("");
  return oneLine.length > 200 ? `${oneLine.slice(0, 200)}…` : oneLine;
}

/**
 * Where a redirect address sends the operator, for the consent screen, and
 * what the web app compares the final redirect to before it navigates.
 * `URL.origin` is the string "null" for an app's own scheme such as
 * `cursor://`, so those are named by scheme and host instead.
 */
export function returnOrigin(redirectUri: string): string {
  const url = new URL(redirectUri);
  return url.origin !== "null" ? url.origin : `${url.protocol}//${url.host}`;
}

/**
 * The name the consent screen shows. Attacker-authored by definition, which is
 * why the screen shows the return address beside it and treats the name as a
 * claim; here it is only kept short and single-line.
 */
function parseClientName(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw invalidMetadata("client_name must be a string.");
  }
  const name = value.trim();
  if (name === "") {
    return null;
  }
  if (hasControlCharacter(name) || Array.from(name).length > MAX_CLIENT_NAME_LENGTH) {
    throw invalidMetadata(
      `client_name must be one line of ${MAX_CLIENT_NAME_LENGTH} characters or fewer.`,
    );
  }
  // A direction override or an invisible character can make the name the
  // operator reads differ from the one the app sent.
  if (hasInvisibleOrBidiCharacter(name)) {
    throw invalidMetadata("client_name must not contain invisible or text-direction characters.");
  }
  return name;
}

/**
 * Whether a registration skips the hourly cap: every address it registered
 * is a built-in callback, so a code can only go to Claude's or Cursor's own
 * servers. Loopback and configured addresses stay capped.
 */
export function isExemptFromRegistrationCap(redirectUris: readonly string[]): boolean {
  return redirectUris.length > 0 && redirectUris.every((uri) => DEFAULT_REDIRECT_URIS.has(uri));
}

function tooManyRegistrations(): McpOAuthError {
  return new McpOAuthError(
    429,
    "temporarily_unavailable",
    "Too many apps have registered here recently without being approved. Try again in an hour.",
  );
}

export async function registerMcpClient(args: {
  body: unknown;
  now: Date;
  store: McpOAuthStore;
  extraRedirectUris?: readonly string[];
}): Promise<Record<string, unknown>> {
  const registration = parseClientRegistration(args.body, args.extraRedirectUris);
  const exempt = isExemptFromRegistrationCap(registration.redirectUris);

  // A soft cap, read outside the write: two registrations racing past the
  // twentieth is harmless, and the point is a ceiling, not an exact count.
  if (!exempt) {
    const recent = await args.store.recentRegistrations(
      new Date(args.now.getTime() - REGISTRATION_WINDOW_MS),
      REGISTRATION_SCAN_LIMIT,
    );
    if (
      recent.registered >= REGISTRATION_SCAN_LIMIT ||
      recent.unapproved >= MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR
    ) {
      throw tooManyRegistrations();
    }
  }

  const clientId = randomValue();
  const clientSecret =
    registration.tokenEndpointAuthMethod === "none" ? null : randomValue();

  await args.store.transaction(async (transaction) => {
    transaction.setClient(clientId, {
      clientName: registration.clientName,
      redirectUris: registration.redirectUris,
      tokenEndpointAuthMethod: registration.tokenEndpointAuthMethod,
      clientSecretHash: clientSecret === null ? null : hashSecret(clientSecret),
      createdAt: args.now,
      grantedAt: null,
      expiresAt: new Date(args.now.getTime() + UNUSED_CLIENT_TTL_MS),
      cappedAt: exempt ? null : args.now,
      openRequestExpiries: [],
    });
  });

  // The registered values, not the requested ones (RFC 7591 §3.2.1): a client
  // learns here that it was given `crm` and both grant types whatever it asked.
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(args.now.getTime() / 1000),
    ...(registration.clientName === null ? {} : { client_name: registration.clientName }),
    redirect_uris: registration.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: registration.tokenEndpointAuthMethod,
    scope: CRM_MCP_SCOPE,
    ...(clientSecret === null ? {} : { client_secret: clientSecret, client_secret_expires_at: 0 }),
  };
}

// ---------- authorization request ----------

const MAX_STATE_LENGTH = 2048;

export type McpAuthorizeOutcome =
  /** Send the browser here: the consent screen, or back with an error. */
  | { kind: "redirect"; location: string }
  /**
   * Show this and stop. Used until the client and its redirect address are
   * both proven, because redirecting before then is an open redirect.
   */
  | { kind: "refuse"; message: string };

function errorRedirect(
  redirectUri: string,
  error: string,
  description: string,
  state: string | null,
): McpAuthorizeOutcome {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  url.searchParams.set("error_description", description);
  if (state !== null) {
    url.searchParams.set("state", state);
  }
  return { kind: "redirect", location: url.href };
}

const NOT_A_VALID_CONNECTION = "This connection request is not valid. Start again from the app that asked to connect.";

/**
 * `GET /oauth/authorize`: check the request, park it, send the operator to the
 * consent screen.
 *
 * Nothing is granted here and nobody is identified. The portal decides who is
 * approving, behind its own gate, so this endpoint needs no session of its own
 * and cannot be talked into approving anything.
 */
export async function startMcpAuthorization(args: {
  query: unknown;
  now: Date;
  store: McpOAuthStore;
  endpoints: McpEndpoints;
}): Promise<McpAuthorizeOutcome> {
  const params = singleValuedParams(args.query);
  if (params === null) {
    return { kind: "refuse", message: NOT_A_VALID_CONNECTION };
  }

  const clientId = params.client_id;
  if (clientId === undefined || !OPAQUE_VALUE.test(clientId)) {
    return { kind: "refuse", message: NOT_A_VALID_CONNECTION };
  }
  const client = await args.store.reads().getClient(clientId);
  if (client === null) {
    return { kind: "refuse", message: NOT_A_VALID_CONNECTION };
  }

  // Required even for a client with one registered address, so the value
  // compared at the token endpoint is always one the client stated.
  const redirectUri = params.redirect_uri;
  if (redirectUri === undefined || !client.redirectUris.includes(redirectUri)) {
    return { kind: "refuse", message: NOT_A_VALID_CONNECTION };
  }

  // From here the address is proven, so errors go back to the client.
  const rawState = params.state;
  if (
    rawState !== undefined &&
    (rawState.length > MAX_STATE_LENGTH || hasControlCharacter(rawState))
  ) {
    return errorRedirect(redirectUri, "invalid_request", "state is malformed.", null);
  }
  const state = rawState === undefined || rawState === "" ? null : rawState;

  if (params.response_type !== "code") {
    return errorRedirect(
      redirectUri,
      "unsupported_response_type",
      "Only the authorization code flow is supported.",
      state,
    );
  }
  if (params.code_challenge_method !== "S256") {
    return errorRedirect(redirectUri, "invalid_request", "PKCE with S256 is required.", state);
  }
  const codeChallenge = params.code_challenge;
  if (codeChallenge === undefined || !CODE_CHALLENGE.test(codeChallenge)) {
    return errorRedirect(redirectUri, "invalid_request", "code_challenge is malformed.", state);
  }
  if (params.resource !== undefined && params.resource !== args.endpoints.resource) {
    return errorRedirect(
      redirectUri,
      "invalid_target",
      `This server only issues tokens for ${args.endpoints.resource}.`,
      state,
    );
  }

  // `scope` is not checked: every grant is `crm`, and the token response says
  // so. Refusing a scope some client sends by habit would fail a connection
  // for no gain.
  const requestId = randomValue();
  const expiresAt = new Date(args.now.getTime() + AUTH_REQUEST_TTL_MS);
  const parked = await args.store.transaction(async (transaction) => {
    const current = await transaction.getClient(clientId);
    if (current === null) {
      return "gone" as const;
    }
    const open = current.openRequestExpiries.filter((expiry) => expiry.getTime() > args.now.getTime());
    if (open.length >= MAX_OPEN_REQUESTS_PER_CLIENT) {
      return "full" as const;
    }
    transaction.setClient(clientId, { ...current, openRequestExpiries: [...open, expiresAt] });
    transaction.setAuthRequest(requestId, {
      clientId,
      redirectUri,
      codeChallenge,
      state,
      scope: CRM_MCP_SCOPE,
      resource: args.endpoints.resource,
      createdAt: args.now,
      expiresAt,
      status: "pending",
      codeHash: null,
      codeExpiresAt: null,
      approvedByUid: null,
      decidedAt: null,
      grantId: null,
    });
    return "parked" as const;
  });
  if (parked === "gone") {
    return { kind: "refuse", message: NOT_A_VALID_CONNECTION };
  }
  if (parked === "full") {
    return errorRedirect(
      redirectUri,
      "temporarily_unavailable",
      `This app already has ${MAX_OPEN_REQUESTS_PER_CLIENT} connection requests open. Finish or wait for one of them, then try again.`,
      state,
    );
  }

  const consent = new URL(args.endpoints.consent);
  consent.searchParams.set("request", requestId);
  return { kind: "redirect", location: consent.href };
}

// ---------- consent, behind crmPortalApi ----------

export type CrmMcpConsentStore = {
  describeMcpConnection(args: { requestId: string; now: Date }): Promise<CrmMcpConnectionView>;
  listMcpConnections(args: { now: Date }): Promise<CrmMcpConnectionsView>;
  revokeMcpConnection(args: { grantId: string; now: Date }): Promise<CrmMcpRevokeView>;
  approveMcpConnection(args: {
    requestId: string;
    approverUid: string;
    now: Date;
  }): Promise<CrmMcpDecisionView>;
  denyMcpConnection(args: { requestId: string; now: Date }): Promise<CrmMcpDecisionView>;
};

/** Request and grant ids share the minted shape; `./api` validates before calling. */
export function isMcpRequestId(value: string): boolean {
  return OPAQUE_VALUE.test(value);
}

export const isMcpGrantId = isMcpRequestId;

function connectionGone(): HttpsError {
  return new HttpsError(
    "not-found",
    "This connection request has expired or was already answered. Start again from the app that asked to connect.",
  );
}

function isAnswerable(
  request: McpAuthRequestRecord | null,
  now: Date,
): request is McpAuthRequestRecord {
  return (
    request !== null &&
    request.status === "pending" &&
    request.expiresAt.getTime() > now.getTime()
  );
}

function withParams(address: string, params: Record<string, string | null>): string {
  const url = new URL(address);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null) {
      url.searchParams.set(key, value);
    }
  }
  return url.href;
}

function laterOf(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}

export function createMcpConsentStore(
  store: McpOAuthStore,
  extraRedirectUris: readonly string[] = [],
): CrmMcpConsentStore {
  return {
    async describeMcpConnection({ requestId, now }) {
      const reads = store.reads();
      const request = await reads.getAuthRequest(requestId);
      if (!isAnswerable(request, now)) {
        throw connectionGone();
      }
      const client = await reads.getClient(request.clientId);
      if (client === null) {
        throw connectionGone();
      }
      return {
        requestId,
        clientName: client.clientName,
        returnsTo: returnOrigin(request.redirectUri),
        returnsToKind: redirectKind(request.redirectUri, extraRedirectUris),
        expiresAt: request.expiresAt.toISOString(),
      };
    },

    async listMcpConnections({ now }) {
      const grants = await store.listUnrevokedGrants(MCP_CONNECTION_LIST_LIMIT + 1);
      const reads = store.reads();
      const live = grants
        .filter(({ grant }) => grant.expiresAt.getTime() > now.getTime())
        .sort((a, b) => b.grant.createdAt.getTime() - a.grant.createdAt.getTime() || (a.grantId < b.grantId ? -1 : 1));
      const connections = await Promise.all(
        live.slice(0, MCP_CONNECTION_LIST_LIMIT).map(async ({ grantId, grant }) => {
          const client = await reads.getClient(grant.clientId);
          return {
            grantId,
            clientName: client?.clientName ?? null,
            connectedAt: grant.createdAt.toISOString(),
            lastRefreshedAt: grant.refreshedAt === null ? null : grant.refreshedAt.toISOString(),
            expiresAt: grant.expiresAt.toISOString(),
          };
        }),
      );
      return { asOf: now.toISOString(), connections, truncated: grants.length > MCP_CONNECTION_LIST_LIMIT };
    },

    async revokeMcpConnection({ grantId, now }) {
      const changed = await store.transaction(async (transaction) => {
        const grant = await transaction.getGrant(grantId);
        if (grant === null) {
          return null;
        }
        if (grant.revokedAt !== null) {
          return false;
        }
        transaction.setGrant(grantId, { ...grant, revokedAt: now, revokedReason: "operator_revoked" });
        return true;
      });
      if (changed === null) {
        throw new HttpsError("not-found", "That agent connection no longer exists.");
      }
      // After the grant is revoked, which already cuts every token off at
      // its next use: deleting them is housekeeping, and a retry repeats it.
      await store.deleteTokensOfGrant(grantId);
      return { grantId, changed, changedAt: now.toISOString() };
    },

    async approveMcpConnection({ requestId, approverUid, now }) {
      const approved = await store.transaction(async (transaction) => {
        const request = await transaction.getAuthRequest(requestId);
        if (!isAnswerable(request, now)) {
          return null;
        }
        if ((await transaction.getClient(request.clientId)) === null) {
          return null;
        }
        const secret = randomValue();
        transaction.setAuthRequest(requestId, {
          ...request,
          status: "approved",
          codeHash: hashSecret(secret),
          codeExpiresAt: new Date(now.getTime() + AUTH_CODE_TTL_MS),
          approvedByUid: approverUid,
          decidedAt: now,
        });
        // The request id travels inside the code so the exchange is a direct
        // read rather than a query; the secret half is what proves it.
        return { request, code: `${requestId}.${secret}` };
      });

      if (approved === null) {
        throw connectionGone();
      }
      return {
        redirectUrl: withParams(approved.request.redirectUri, {
          code: approved.code,
          state: approved.request.state,
        }),
      };
    },

    async denyMcpConnection({ requestId, now }) {
      const denied = await store.transaction(async (transaction) => {
        const request = await transaction.getAuthRequest(requestId);
        if (!isAnswerable(request, now)) {
          return null;
        }
        transaction.setAuthRequest(requestId, { ...request, status: "denied", decidedAt: now });
        return request;
      });

      if (denied === null) {
        throw connectionGone();
      }
      return {
        redirectUrl: withParams(denied.redirectUri, {
          error: "access_denied",
          error_description: "The operator declined the connection.",
          state: denied.state,
        }),
      };
    },
  };
}

// ---------- token endpoint ----------

export type McpTokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

/**
 * `Authorization: Basic`, per RFC 6749 §2.3.1: each half form-urlencoded, then
 * base64. Null for anything else, including a Bearer header, which has no
 * business at the token endpoint.
 */
function parseBasicAuthorization(header: string): { id: string; secret: string } | null {
  const match = /^basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (match === null) {
    return null;
  }
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator < 0) {
    return null;
  }
  try {
    return {
      id: decodeURIComponent(decoded.slice(0, separator).replace(/\+/g, " ")),
      secret: decodeURIComponent(decoded.slice(separator + 1).replace(/\+/g, " ")),
    };
  } catch {
    return null;
  }
}

/**
 * Which registered client is calling, proven.
 *
 * The two secret-bearing methods are accepted interchangeably for a
 * confidential client, because clients disagree about which they prefer and
 * both carry the same secret over the same TLS. What is refused is using both
 * at once, a secret on a public client, and a public client pretending to be a
 * confidential one.
 */
async function authenticateClient(
  params: Record<string, string>,
  authorization: string | undefined,
  reads: McpOAuthReads,
): Promise<string> {
  let basic: { id: string; secret: string } | null = null;
  if (authorization !== undefined && authorization.trim() !== "") {
    basic = parseBasicAuthorization(authorization);
    if (basic === null) {
      throw invalidClient();
    }
  }

  if (basic !== null && params.client_secret !== undefined) {
    throw invalidRequest("Use one client authentication method, not two.");
  }
  if (basic !== null && params.client_id !== undefined && params.client_id !== basic.id) {
    throw invalidClient();
  }

  const clientId = basic?.id ?? params.client_id;
  if (clientId === undefined || !OPAQUE_VALUE.test(clientId)) {
    throw invalidClient();
  }
  const client = await reads.getClient(clientId);
  if (client === null) {
    throw invalidClient();
  }

  const secret = basic?.secret ?? params.client_secret;
  if (client.clientSecretHash === null) {
    if (secret !== undefined) {
      throw invalidClient();
    }
  } else if (secret === undefined || !sameDigest(hashSecret(secret), client.clientSecretHash)) {
    throw invalidClient();
  }
  return clientId;
}

function mintTokens(
  transaction: McpOAuthTransaction,
  grantId: string,
  clientId: string,
  now: Date,
): McpTokenResponse {
  const accessToken = `${ACCESS_TOKEN_PREFIX}${randomValue()}`;
  const refreshToken = `${REFRESH_TOKEN_PREFIX}${randomValue()}`;

  transaction.setToken(hashSecret(accessToken), {
    kind: "access",
    grantId,
    clientId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000),
    rotatedAt: null,
  });
  transaction.setToken(hashSecret(refreshToken), {
    kind: "refresh",
    grantId,
    clientId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
    rotatedAt: null,
  });

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: CRM_MCP_SCOPE,
  };
}

type Exchange = { tokens: McpTokenResponse } | { error: McpOAuthError };

const CODE_NOT_VALID = "The authorization code is not valid.";

async function exchangeAuthorizationCode(args: {
  params: Record<string, string>;
  clientId: string;
  now: Date;
  store: McpOAuthStore;
}): Promise<Exchange> {
  const { params, clientId, now } = args;

  const code = params.code;
  if (code === undefined) {
    return { error: invalidRequest("code is required.") };
  }
  if (params.redirect_uri === undefined) {
    return { error: invalidRequest("redirect_uri is required.") };
  }
  if (params.code_verifier === undefined) {
    return { error: invalidRequest("code_verifier is required.") };
  }
  const parts = AUTHORIZATION_CODE.exec(code);
  if (parts === null) {
    return { error: invalidGrant(CODE_NOT_VALID) };
  }
  const [, requestId, secret] = parts;

  return args.store.transaction<Exchange>(async (transaction) => {
    const request = await transaction.getAuthRequest(requestId);
    // Read before any write, as a transaction requires; used on success.
    const client = await transaction.getClient(clientId);
    if (
      request === null ||
      client === null ||
      request.clientId !== clientId ||
      request.codeHash === null ||
      !sameDigest(hashSecret(secret), request.codeHash)
    ) {
      // Not proven to be this code, so nothing is touched: a guess must not be
      // able to burn someone else's code.
      return { error: invalidGrant(CODE_NOT_VALID) };
    }

    if (request.status === "used") {
      // The real code, presented twice. Whoever holds it now may not be the
      // client that exchanged it first, so what it produced is withdrawn.
      if (request.grantId !== null) {
        const grant = await transaction.getGrant(request.grantId);
        if (grant !== null && grant.revokedAt === null) {
          transaction.setGrant(request.grantId, {
            ...grant,
            revokedAt: now,
            revokedReason: "code_replayed",
          });
        }
      }
      return { error: invalidGrant(CODE_NOT_VALID) };
    }
    if (request.status !== "approved" || request.approvedByUid === null) {
      return { error: invalidGrant(CODE_NOT_VALID) };
    }

    // From here the code is spent whatever happens next.
    let failure: McpOAuthError | null = null;
    if (request.codeExpiresAt === null || request.codeExpiresAt.getTime() <= now.getTime()) {
      failure = invalidGrant("The authorization code has expired.");
    } else if (params.redirect_uri !== request.redirectUri) {
      failure = invalidGrant("redirect_uri does not match the authorization request.");
    } else if (
      !CODE_VERIFIER.test(params.code_verifier) ||
      s256(params.code_verifier) !== request.codeChallenge
    ) {
      failure = invalidGrant("code_verifier does not match the code challenge.");
    } else if (params.resource !== undefined && params.resource !== request.resource) {
      failure = new McpOAuthError(400, "invalid_target", "resource does not match the grant.");
    }
    if (failure !== null) {
      transaction.setAuthRequest(requestId, { ...request, status: "used", grantId: null });
      return { error: failure };
    }

    const grantId = randomValue();
    const expiresAt = new Date(now.getTime() + GRANT_TTL_MS);
    transaction.setGrant(grantId, {
      clientId,
      uid: request.approvedByUid,
      scope: request.scope,
      resource: request.resource,
      createdAt: now,
      refreshedAt: null,
      expiresAt,
      revokedAt: null,
      revokedReason: null,
    });
    transaction.setClient(clientId, { ...client, grantedAt: now, expiresAt: laterOf(client.expiresAt, expiresAt) });
    transaction.setAuthRequest(requestId, { ...request, status: "used", grantId });
    return { tokens: mintTokens(transaction, grantId, clientId, now) };
  });
}

const REFRESH_NOT_VALID = "The refresh token is not valid.";

async function exchangeRefreshToken(args: {
  params: Record<string, string>;
  clientId: string;
  now: Date;
  store: McpOAuthStore;
}): Promise<Exchange> {
  const { params, clientId, now } = args;

  const refreshToken = params.refresh_token;
  if (refreshToken === undefined) {
    return { error: invalidRequest("refresh_token is required.") };
  }
  if (!REFRESH_TOKEN.test(refreshToken)) {
    return { error: invalidGrant(REFRESH_NOT_VALID) };
  }
  const tokenHash = hashSecret(refreshToken);

  return args.store.transaction<Exchange>(async (transaction) => {
    const token = await transaction.getToken(tokenHash);
    if (token === null || token.kind !== "refresh" || token.clientId !== clientId) {
      return { error: invalidGrant(REFRESH_NOT_VALID) };
    }
    const grant = await transaction.getGrant(token.grantId);
    if (grant === null || grant.revokedAt !== null || grant.clientId !== clientId) {
      return { error: invalidGrant(REFRESH_NOT_VALID) };
    }
    const client = await transaction.getClient(clientId);
    if (client === null) {
      return { error: invalidGrant(REFRESH_NOT_VALID) };
    }

    if (token.rotatedAt !== null) {
      if (now.getTime() - token.rotatedAt.getTime() > REFRESH_REUSE_GRACE_MS) {
        transaction.setGrant(token.grantId, {
          ...grant,
          revokedAt: now,
          revokedReason: "refresh_reused",
        });
      }
      return { error: invalidGrant(REFRESH_NOT_VALID) };
    }
    if (token.expiresAt.getTime() <= now.getTime()) {
      return { error: invalidGrant("The refresh token has expired. Connect again.") };
    }
    if (params.resource !== undefined && params.resource !== grant.resource) {
      return {
        error: new McpOAuthError(400, "invalid_target", "resource does not match the grant."),
      };
    }

    // Using a grant keeps it, and its client, for another full lifetime.
    const expiresAt = new Date(now.getTime() + GRANT_TTL_MS);
    transaction.setToken(tokenHash, { ...token, rotatedAt: now });
    transaction.setGrant(token.grantId, { ...grant, refreshedAt: now, expiresAt });
    transaction.setClient(clientId, { ...client, expiresAt: laterOf(client.expiresAt, expiresAt) });
    return { tokens: mintTokens(transaction, token.grantId, clientId, now) };
  });
}

/** `POST /oauth/token`. Throws `McpOAuthError` for every refusal. */
export async function exchangeMcpToken(args: {
  body: unknown;
  authorization: string | undefined;
  now: Date;
  store: McpOAuthStore;
}): Promise<McpTokenResponse> {
  const params = singleValuedParams(args.body);
  if (params === null) {
    throw invalidRequest("Every parameter must appear once, as a string.");
  }

  const clientId = await authenticateClient(params, args.authorization, args.store.reads());

  let exchange: Exchange;
  switch (params.grant_type) {
    case "authorization_code":
      exchange = await exchangeAuthorizationCode({ params, clientId, now: args.now, store: args.store });
      break;
    case "refresh_token":
      exchange = await exchangeRefreshToken({ params, clientId, now: args.now, store: args.store });
      break;
    case undefined:
      throw invalidRequest("grant_type is required.");
    default:
      throw new McpOAuthError(
        400,
        "unsupported_grant_type",
        "Only authorization_code and refresh_token are supported.",
      );
  }

  if ("error" in exchange) {
    throw exchange.error;
  }
  return exchange.tokens;
}

// ---------- bearer tokens on /mcp ----------

/**
 * Who a verified MCP request is from, shaped like the callable runtime's
 * `auth` so `dispatchCrmApi` can run its own gate over it a second time.
 */
export type McpCaller = {
  uid: string;
  token: Record<string, unknown>;
  clientId: string;
};

/**
 * The live Auth record's claims for a uid, shaped like a decoded ID token, or
 * null when there is no such user or it is disabled. A lookup that fails for
 * any other reason throws, because "Auth was unreachable" must read as a
 * server error rather than a revoked connection.
 */
export type McpOperatorLookup = (uid: string) => Promise<Record<string, unknown> | null>;

/**
 * Not trimmed: Node has already stripped the whitespace HTTP allows around a
 * header value, so anything left (a trailing newline, a second token) is part
 * of what the client sent and makes the header malformed.
 */
function parseBearer(header: string | undefined): string | null {
  if (header === undefined) {
    return null;
  }
  const match = /^bearer +(\S+)$/i.exec(header);
  return match !== null && ACCESS_TOKEN.test(match[1]) ? match[1] : null;
}

/**
 * The caller behind an access token, or null.
 *
 * Null covers every way of not being the operator: no token, an unknown or
 * expired one, a revoked grant, a user who has since lost the claim or been
 * disabled. So the endpoint answers all of them with the same 401.
 */
export async function verifyMcpAccessToken(args: {
  authorization: string | undefined;
  now: Date;
  store: McpOAuthStore;
  lookupOperator: McpOperatorLookup;
  operatorEmails: readonly string[];
}): Promise<McpCaller | null> {
  const accessToken = parseBearer(args.authorization);
  if (accessToken === null) {
    return null;
  }

  const reads = args.store.reads();
  const token = await reads.getToken(hashSecret(accessToken));
  if (token === null || token.kind !== "access" || token.expiresAt.getTime() <= args.now.getTime()) {
    return null;
  }
  const grant = await reads.getGrant(token.grantId);
  if (grant === null || grant.revokedAt !== null || grant.clientId !== token.clientId) {
    return null;
  }

  const claims = await args.lookupOperator(grant.uid);
  if (claims === null) {
    return null;
  }
  try {
    assertCrmAdmin({ uid: grant.uid, token: claims }, args.operatorEmails);
  } catch {
    return null;
  }
  return { uid: grant.uid, token: claims, clientId: token.clientId };
}

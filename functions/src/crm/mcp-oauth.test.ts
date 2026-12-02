/**
 * The CRM's OAuth authorization server, as an attack surface.
 *
 * Everything a client sends here is attacker-authored: registration is open to
 * the internet by design, and a request id or code can be pasted by anyone. So
 * the redirect allowlist leads, with every payload that was considered and the
 * reason it must fail, and the rest of the file walks the flow in the order a
 * client does. Add the payload to the table *before* touching the check.
 *
 *   cd functions && npm run build && node --test lib/crm/mcp-oauth.test.js
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { URL } from "node:url";
import { HttpsError } from "firebase-functions/v2/https";

import { createMemoryMcpOAuthStore, type MemoryMcpOAuthStore } from "./mcp-memory-store";
import {
  authorizationServerMetadata,
  createMcpConsentStore,
  exchangeMcpToken,
  hashSecret,
  isAllowedRedirectUri,
  MAX_OPEN_REQUESTS_PER_CLIENT,
  MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR,
  mcpEndpoints,
  McpOAuthError,
  parseClientRegistration,
  protectedResourceMetadata,
  redirectKind,
  registerMcpClient,
  s256,
  startMcpAuthorization,
  verifyMcpAccessToken,
  type McpTokenResponse,
} from "./mcp-oauth";

const ORIGIN = "https://crm.example.com";
const ENDPOINTS = mcpEndpoints(ORIGIN);
const NOW = new Date("2026-09-25T09:00:00.000Z");
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const LOOPBACK = "http://localhost:53682/callback";
const OPERATOR_UID = "operator-uid";
const OPERATOR_EMAILS: readonly string[] = ["ops@example.com"];
const OPERATOR_CLAIMS = { email: "ops@example.com", email_verified: true, crmAdmin: true };

function later(ms: number): Date {
  return new Date(NOW.getTime() + ms);
}

// ---------- the redirect allowlist ----------

/**
 * Every one of these must be refused at registration. The comment is why it is
 * dangerous if it got through, or which check it exists to exercise.
 */
const MUST_REJECT: ReadonlyArray<[unknown, string]> = [
  ["https://claude.ai.evil.example/api/mcp/auth_callback", "suffix-matched host"],
  ["https://evil.claude.ai/api/mcp/auth_callback", "subdomain of an allowed host"],
  ["https://www.claude.ai/api/mcp/auth_callback", "only the exact host is allowed"],
  ["https://evil.example/api/mcp/auth_callback", "right path, wrong host"],
  ["https://claude.ai@evil.example/api/mcp/auth_callback", "userinfo makes the host evil.example"],
  ["https://evil.example/?next=https://claude.ai/api/mcp/auth_callback", "allowed URL inside a query"],
  ["http://claude.ai/api/mcp/auth_callback", "plain http to a public host"],
  ["https://claude.ai:8443/api/mcp/auth_callback", "non-default port"],
  ["https://claude.ai/api/mcp/auth_callback#", "empty fragment"],
  ["https://claude.ai/api/mcp/auth_callback#code", "fragment"],
  ["https://claude.ai/api/mcp/auth_callback?next=https://evil.example", "query on the Claude callback"],
  ["https://claude.ai/api/mcp/auth_callback/", "trailing slash is a different address"],
  ["https://claude.ai/api/mcp/x/../auth_callback", "dot segment that normalises to allowed"],
  ["https://claude.ai/api/mcp/%2e%2e/mcp/auth_callback", "encoded dot segment"],
  ["https://CLAUDE.AI/api/mcp/auth_callback", "non-canonical host case"],
  ["https://claude.ai/api/mcp/auth_callback\n", "trailing newline"],
  ["https://claude.ai/api/mcp/auth_\tcallback", "tab the URL parser would silently delete"],
  ["https://claude.ai/api/mcp/auth_callback\u0000", "NUL"],
  ["javascript:alert(1)//http://localhost/", "script scheme"],
  ["data:text/html,<script>alert(1)</script>", "data scheme"],
  ["file:///etc/passwd", "file scheme"],
  ["http://localhost.evil.example/callback", "loopback name as a subdomain"],
  ["http://127.0.0.1.nip.io/callback", "wildcard DNS that resolves to loopback"],
  ["http://localhost@evil.example/callback", "loopback as userinfo"],
  ["http://user:pass@localhost/callback", "credentials in a loopback address"],
  ["http://LOCALHOST:3000/callback", "non-canonical loopback case"],
  ["http://127.1:3000/callback", "short-form address that normalises to loopback"],
  ["http://0.0.0.0:3000/callback", "all interfaces, not loopback"],
  ["http://[::ffff:127.0.0.1]:3000/callback", "IPv4-mapped IPv6"],
  ["https://localhost:3000/callback", "loopback is plain http only"],
  ["http://localhost:3000\\@evil.example/", "backslash the browser reads as a slash"],
  ["//localhost:3000/callback", "protocol-relative"],
  ["https://claude.com/api/mcp/auth_callback", "a callback Claude does not publish"],
  ["claude://claude.ai/mcp-auth-callback/sdk", "an app scheme nobody added to the configuration"],
  ["cursor://anysphere.cursor-mcp/oauth/callback", "Cursor's older app scheme, not built in"],
  ["https://cursor.com/agents/mcp/oauth/callback", "Cursor's callback without www"],
  ["https://www.cursor.com/agents/mcp/oauth/callback/", "Cursor's callback, trailing slash"],
  ["https://www.cursor.com/agents/mcp/oauth/callback?next=x", "Cursor's callback with a query"],
  ["http://www.cursor.com/agents/mcp/oauth/callback", "Cursor's callback over plain http"],
  ["https://agents.example.net/oauth/callback", "an agent platform not added to the configuration"],
  ["/callback", "relative"],
  ["", "empty"],
  [`http://localhost:3000/${"a".repeat(600)}`, "over the length cap"],
  [null, "not a string"],
  [42, "not a string"],
  [[CLAUDE], "an array holding an allowed value"],
  [{ href: CLAUDE }, "an object holding an allowed value"],
];

const MUST_ACCEPT: readonly string[] = [
  // Claude on the web, desktop and mobile.
  "https://claude.ai/api/mcp/auth_callback",
  // Cursor's web and cloud agents; its desktop app uses loopback.
  "https://www.cursor.com/agents/mcp/oauth/callback",
  // Claude Code and the Cursor desktop app.
  "http://localhost:8787/callback",
  "http://localhost:53682/callback",
  "http://localhost/callback",
  "http://127.0.0.1:8080/oauth/callback",
  "http://[::1]:3000/callback",
  "http://localhost:3000/callback?session=1",
];

describe("redirect address allowlist", () => {
  for (const [payload, reason] of MUST_REJECT) {
    it(`rejects ${JSON.stringify(payload)} (${reason})`, () => {
      assert.equal(isAllowedRedirectUri(payload), false);
    });
  }

  for (const address of MUST_ACCEPT) {
    it(`accepts ${address}`, () => {
      assert.equal(isAllowedRedirectUri(address), true);
    });
  }

  const EXTRA = "https://agents.example.net/oauth/callback";

  it("accepts an address the configuration adds, exactly as written", () => {
    assert.equal(isAllowedRedirectUri(EXTRA, [EXTRA]), true);
    assert.equal(isAllowedRedirectUri(`${EXTRA}/`, [EXTRA]), false);
    assert.equal(isAllowedRedirectUri(`${EXTRA}?next=x`, [EXTRA]), false);
    assert.equal(isAllowedRedirectUri("https://agents.example.net@evil.example/oauth/callback", [EXTRA]), false);
  });

  it("accepts an app's own scheme only when the configuration adds it", () => {
    const CURSOR_APP = "cursor://anysphere.cursor-mcp/oauth/callback";
    assert.equal(isAllowedRedirectUri(CURSOR_APP), false);
    assert.equal(isAllowedRedirectUri(CURSOR_APP, [CURSOR_APP]), true);
    assert.equal(isAllowedRedirectUri("cursor://evil.example/oauth/callback", [CURSOR_APP]), false);
  });

  it("says whose callback an allowed address is", () => {
    assert.equal(redirectKind(CLAUDE), "claude");
    assert.equal(redirectKind("https://www.cursor.com/agents/mcp/oauth/callback"), "cursor");
    assert.equal(redirectKind(LOOPBACK), "loopback");
    assert.equal(redirectKind(EXTRA, [EXTRA]), "configured");
    // A loopback address the configuration also names is still the configuration's.
    assert.equal(redirectKind("http://localhost:9000/cb", ["http://localhost:9000/cb"]), "configured");
  });

  it("registers a configured address only when the configuration is passed", async () => {
    const store = createMemoryMcpOAuthStore();
    await assert.rejects(registerMcpClient({ body: { redirect_uris: [EXTRA] }, now: NOW, store }), McpOAuthError);
    const registered = await registerMcpClient({
      body: { redirect_uris: [EXTRA] },
      now: NOW,
      store,
      extraRedirectUris: [EXTRA],
    });
    assert.deepEqual(registered.redirect_uris, [EXTRA]);
  });
});

// ---------- registration ----------

async function oauthErrorOf(run: () => unknown): Promise<McpOAuthError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof McpOAuthError, `expected an McpOAuthError, got ${String(error)}`);
    return error;
  }
  return assert.fail("expected an OAuth error");
}

async function httpsErrorOf(run: () => Promise<unknown>): Promise<HttpsError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof HttpsError, `expected an HttpsError, got ${String(error)}`);
    return error;
  }
  return assert.fail("expected an HttpsError");
}

describe("client registration", () => {
  const invalid: ReadonlyArray<[unknown, string]> = [
    [null, "invalid_client_metadata"],
    ["redirect_uris=x", "invalid_client_metadata"],
    [[CLAUDE], "invalid_client_metadata"],
    [{}, "invalid_redirect_uri"],
    [{ redirect_uris: [] }, "invalid_redirect_uri"],
    [{ redirect_uris: CLAUDE }, "invalid_redirect_uri"],
    [{ redirect_uris: [CLAUDE, 7] }, "invalid_redirect_uri"],
    [{ redirect_uris: [CLAUDE, "https://evil.example/cb"] }, "invalid_redirect_uri"],
    [
      { redirect_uris: Array.from({ length: 6 }, (_, port) => `http://localhost:${3000 + port}/cb`) },
      "invalid_redirect_uri",
    ],
    [{ redirect_uris: [CLAUDE], token_endpoint_auth_method: "private_key_jwt" }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], token_endpoint_auth_method: 1 }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], grant_types: ["client_credentials"] }, "invalid_client_metadata"],
    [
      { redirect_uris: [CLAUDE], grant_types: ["authorization_code", "implicit"] },
      "invalid_client_metadata",
    ],
    [{ redirect_uris: [CLAUDE], grant_types: ["refresh_token"] }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], grant_types: "authorization_code" }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], response_types: ["token"] }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: 12 }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: "Claude\nApproved by the operator" }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: "x".repeat(101) }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: "Claude\u202Eedoc" }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: "Cla\u200Bude" }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: "\u2066Claude\u2069" }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: "Claude\u0085" }, "invalid_client_metadata"],
    [{ redirect_uris: [CLAUDE], client_name: "Claude\u200F" }, "invalid_client_metadata"],
  ];

  for (const [body, code] of invalid) {
    it(`refuses ${JSON.stringify(body)} with ${code}`, async () => {
      const error = await oauthErrorOf(() => parseClientRegistration(body));
      assert.equal(error.code, code);
      assert.equal(error.status, 400);
    });
  }

  it("defaults to client_secret_basic, as RFC 7591 does, and issues a secret", async () => {
    const store = createMemoryMcpOAuthStore();
    const response = await registerMcpClient({ body: { redirect_uris: [CLAUDE] }, now: NOW, store });

    assert.equal(response.token_endpoint_auth_method, "client_secret_basic");
    assert.equal(typeof response.client_secret, "string");
    assert.equal(response.client_secret_expires_at, 0);
  });

  it("stores the secret only as a digest", async () => {
    const store = createMemoryMcpOAuthStore();
    const response = await registerMcpClient({
      body: { redirect_uris: [CLAUDE], token_endpoint_auth_method: "client_secret_post" },
      now: NOW,
      store,
    });
    const stored = store.tables.clients.get(String(response.client_id));

    assert.ok(stored);
    assert.equal(stored.clientSecretHash, hashSecret(String(response.client_secret)));
    assert.equal(JSON.stringify(stored).includes(String(response.client_secret)), false);
  });

  it("issues no secret to a public client", async () => {
    const store = createMemoryMcpOAuthStore();
    const response = await registerMcpClient({
      body: { redirect_uris: [LOOPBACK], token_endpoint_auth_method: "none" },
      now: NOW,
      store,
    });

    assert.equal("client_secret" in response, false);
    assert.equal(store.tables.clients.get(String(response.client_id))?.clientSecretHash, null);
  });

  it("ignores metadata it does not act on, and does not store it", async () => {
    const store = createMemoryMcpOAuthStore();
    const response = await registerMcpClient({
      body: {
        redirect_uris: [CLAUDE],
        token_endpoint_auth_method: "none",
        logo_uri: "https://evil.example/logo.png",
        software_statement: "x",
        scope: "admin",
      },
      now: NOW,
      store,
    });

    assert.equal(response.scope, "crm");
    assert.deepEqual(Object.keys(store.tables.clients.get(String(response.client_id)) ?? {}).sort(), [
      "cappedAt",
      "clientName",
      "clientSecretHash",
      "createdAt",
      "expiresAt",
      "grantedAt",
      "openRequestExpiries",
      "redirectUris",
      "tokenEndpointAuthMethod",
    ]);
  });

  it("names the address it refused, so a new client says exactly what to allow", async () => {
    const error = await oauthErrorOf(() =>
      parseClientRegistration({
        redirect_uris: [CLAUDE, "https://chatgpt.example/oauth/callback"],
      }),
    );
    assert.match(
      error.description,
      /^This server only returns to an approved app's callback or to a loopback address\. Refused: https:\/\/chatgpt\.example\/oauth\/callback\. The CRM's owner can allow it in mcp\.extraRedirectUris\.$/,
    );
  });

  it("does not echo control characters or unbounded text from a refused address", async () => {
    const error = await oauthErrorOf(() =>
      parseClientRegistration({ redirect_uris: [`https://evil.example/\r\n${"x".repeat(500)}`] }),
    );
    assert.equal(/[\r\n]/.test(error.description), false);
    assert.ok(error.description.length < 400);
  });

  it("trims the name, drops a blank one and collapses repeated addresses", () => {
    assert.deepEqual(
      parseClientRegistration({ redirect_uris: [CLAUDE, CLAUDE], client_name: "  Claude  " }),
      { clientName: "Claude", redirectUris: [CLAUDE], tokenEndpointAuthMethod: "client_secret_basic" },
    );
    assert.equal(parseClientRegistration({ redirect_uris: [CLAUDE], client_name: "   " }).clientName, null);
  });
});

// ---------- the flow, step by step ----------

type Client = { clientId: string; clientSecret: string | null };

async function registerClient(
  store: MemoryMcpOAuthStore,
  body: Record<string, unknown> = {},
  extraRedirectUris: readonly string[] = [],
): Promise<Client> {
  const response = await registerMcpClient({
    body: { redirect_uris: [CLAUDE, LOOPBACK], client_name: "Claude", token_endpoint_auth_method: "none", ...body },
    now: NOW,
    store,
    extraRedirectUris,
  });
  return {
    clientId: String(response.client_id),
    clientSecret: typeof response.client_secret === "string" ? response.client_secret : null,
  };
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: s256(verifier) };
}

function authorizeQuery(client: Client, challenge: string, extra: Record<string, unknown> = {}) {
  return {
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: CLAUDE,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "state-123",
    scope: "crm",
    resource: ENDPOINTS.resource,
    ...extra,
  };
}

async function startRequest(
  store: MemoryMcpOAuthStore,
  client: Client,
  challenge: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const outcome = await startMcpAuthorization({
    query: authorizeQuery(client, challenge, extra),
    now: NOW,
    store,
    endpoints: ENDPOINTS,
  });
  assert.equal(outcome.kind, "redirect");
  const target = new URL(outcome.location);
  assert.equal(`${target.origin}${target.pathname}`, ENDPOINTS.consent);
  const requestId = target.searchParams.get("request");
  assert.ok(requestId);
  return requestId;
}

async function approveRequest(store: MemoryMcpOAuthStore, requestId: string): Promise<string> {
  const { redirectUrl } = await createMcpConsentStore(store).approveMcpConnection({
    requestId,
    approverUid: OPERATOR_UID,
    now: NOW,
  });
  const code = new URL(redirectUrl).searchParams.get("code");
  assert.ok(code);
  return code;
}

function codeExchange(client: Client, code: string, verifier: string, extra: Record<string, string> = {}) {
  return {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: CLAUDE,
    client_id: client.clientId,
    ...extra,
  };
}

function exchange(
  store: MemoryMcpOAuthStore,
  body: unknown,
  options: { now?: Date; authorization?: string } = {},
): Promise<McpTokenResponse> {
  return exchangeMcpToken({
    body,
    authorization: options.authorization,
    now: options.now ?? NOW,
    store,
  });
}

/** Register, authorize, approve and exchange: a connected client. */
async function connect(store: MemoryMcpOAuthStore, client?: Client) {
  const connected = client ?? (await registerClient(store));
  const { verifier, challenge } = pkce();
  const requestId = await startRequest(store, connected, challenge);
  const code = await approveRequest(store, requestId);
  const tokens = await exchange(store, codeExchange(connected, code, verifier));
  return { client: connected, requestId, code, verifier, tokens };
}

function lookupAs(claims: Record<string, unknown> | null = OPERATOR_CLAIMS) {
  const calls: string[] = [];
  return {
    calls,
    lookup: async (uid: string) => {
      calls.push(uid);
      return claims;
    },
  };
}

function verify(
  store: MemoryMcpOAuthStore,
  accessToken: string,
  options: { now?: Date; claims?: Record<string, unknown> | null } = {},
) {
  return verifyMcpAccessToken({
    authorization: `Bearer ${accessToken}`,
    now: options.now ?? NOW,
    store,
    lookupOperator: lookupAs(options.claims === undefined ? OPERATOR_CLAIMS : options.claims).lookup,
    operatorEmails: OPERATOR_EMAILS,
  });
}

describe("authorization request", () => {
  async function outcomeOf(store: MemoryMcpOAuthStore, query: unknown) {
    return startMcpAuthorization({ query, now: NOW, store, endpoints: ENDPOINTS });
  }

  it("parks a pending request and sends the browser to the consent screen", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const { challenge } = pkce();
    const requestId = await startRequest(store, client, challenge);
    const stored = store.tables.authRequests.get(requestId);

    assert.ok(stored);
    assert.equal(stored.status, "pending");
    assert.equal(stored.scope, "crm");
    assert.equal(stored.resource, ENDPOINTS.resource);
    assert.equal(stored.state, "state-123");
    assert.equal(stored.codeChallenge, challenge);
    assert.equal(stored.expiresAt.getTime(), later(10 * 60_000).getTime());
  });

  it("grants crm whatever scope was asked for, and fills the resource when none was sent", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const requestId = await startRequest(store, client, pkce().challenge, {
      scope: "openid admin",
      resource: undefined,
    });

    assert.equal(store.tables.authRequests.get(requestId)?.scope, "crm");
    assert.equal(store.tables.authRequests.get(requestId)?.resource, ENDPOINTS.resource);
  });

  it("refuses to redirect anywhere until the client and its address are proven", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const { challenge } = pkce();
    const commitsBefore = store.commits();

    const unproven: unknown[] = [
      authorizeQuery({ clientId: "unknown".padEnd(43, "x"), clientSecret: null }, challenge),
      authorizeQuery({ clientId: "short", clientSecret: null }, challenge),
      authorizeQuery(client, challenge, { redirect_uri: undefined }),
      authorizeQuery(client, challenge, { redirect_uri: "https://evil.example/cb" }),
      authorizeQuery(client, challenge, { redirect_uri: "https://claude.com/api/mcp/auth_callback" }),
      authorizeQuery(client, challenge, { redirect_uri: [CLAUDE, "https://evil.example/cb"] }),
      authorizeQuery(client, challenge, { client_id: [client.clientId] }),
      authorizeQuery(client, challenge, { state: { nested: "x" } }),
      "client_id=x",
    ];
    for (const query of unproven) {
      const outcome = await outcomeOf(store, query);
      assert.equal(outcome.kind, "refuse", `for ${JSON.stringify(query)}`);
    }
    assert.equal(store.commits(), commitsBefore);
  });

  it("sends errors back to a proven address, with the state", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const { challenge } = pkce();

    const cases: Array<[Record<string, unknown>, string]> = [
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ code_challenge_method: undefined }, "invalid_request"],
      [{ code_challenge: undefined }, "invalid_request"],
      [{ code_challenge: "too-short" }, "invalid_request"],
      [{ resource: "https://evil.example/mcp" }, "invalid_target"],
      [{ resource: `${ORIGIN}/mcp/` }, "invalid_target"],
    ];
    for (const [extra, error] of cases) {
      const outcome = await outcomeOf(store, authorizeQuery(client, challenge, extra));
      assert.equal(outcome.kind, "redirect");
      const target = new URL(outcome.location);
      assert.equal(`${target.origin}${target.pathname}`, CLAUDE, `for ${JSON.stringify(extra)}`);
      assert.equal(target.searchParams.get("error"), error, `for ${JSON.stringify(extra)}`);
      assert.equal(target.searchParams.get("state"), "state-123");
    }
    assert.equal(store.tables.authRequests.size, 0);
  });

  it("drops a malformed state rather than echoing it", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);

    for (const state of ["a\r\nLocation: https://evil.example", "x".repeat(2049)]) {
      const outcome = await outcomeOf(store, authorizeQuery(client, pkce().challenge, { state }));
      assert.equal(outcome.kind, "redirect");
      const target = new URL(outcome.location);
      assert.equal(target.searchParams.get("error"), "invalid_request");
      assert.equal(target.searchParams.has("state"), false);
    }
  });
});

describe("consent", () => {
  it("describes a pending request by the return origin, not only the claimed name", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store, { client_name: "Definitely the operator's own app" });
    const requestId = await startRequest(store, client, pkce().challenge);

    assert.deepEqual(
      await createMcpConsentStore(store).describeMcpConnection({ requestId, now: NOW }),
      {
        requestId,
        clientName: "Definitely the operator's own app",
        returnsTo: "https://claude.ai",
        returnsToKind: "claude",
        expiresAt: later(10 * 60_000).toISOString(),
      },
    );
  });

  it("describes a configured app scheme by scheme and host, and says the configuration allowed it", async () => {
    const CURSOR_APP = "cursor://anysphere.cursor-mcp/oauth/callback";
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store, { redirect_uris: [CURSOR_APP] }, [CURSOR_APP]);
    const requestId = await startRequest(store, client, pkce().challenge, { redirect_uri: CURSOR_APP });

    const view = await createMcpConsentStore(store, [CURSOR_APP]).describeMcpConnection({ requestId, now: NOW });
    assert.equal(view.returnsTo, "cursor://anysphere.cursor-mcp");
    assert.equal(view.returnsToKind, "configured");

    const { redirectUrl } = await createMcpConsentStore(store).approveMcpConnection({
      requestId,
      approverUid: OPERATOR_UID,
      now: NOW,
    });
    const target = new URL(redirectUrl);
    assert.equal(`${target.protocol}//${target.host}${target.pathname}`, CURSOR_APP);
    assert.match(target.searchParams.get("code") ?? "", /^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    assert.equal(target.searchParams.get("state"), "state-123");
  });

  it("returns the code and state to the registered address, keeping only a digest", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const requestId = await startRequest(store, client, pkce().challenge);

    const { redirectUrl } = await createMcpConsentStore(store).approveMcpConnection({
      requestId,
      approverUid: OPERATOR_UID,
      now: NOW,
    });
    const target = new URL(redirectUrl);
    const code = target.searchParams.get("code") ?? "";
    const stored = store.tables.authRequests.get(requestId);

    assert.equal(`${target.origin}${target.pathname}`, CLAUDE);
    assert.equal(target.searchParams.get("state"), "state-123");
    assert.match(code, /^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    assert.equal(stored?.status, "approved");
    assert.equal(stored?.approvedByUid, OPERATOR_UID);
    assert.equal(stored?.codeHash, hashSecret(code.split(".")[1]));
    assert.equal(JSON.stringify(stored).includes(code.split(".")[1]), false);
  });

  it("declines back to the client with access_denied", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const requestId = await startRequest(store, client, pkce().challenge);

    const { redirectUrl } = await createMcpConsentStore(store).denyMcpConnection({ requestId, now: NOW });
    const target = new URL(redirectUrl);

    assert.equal(target.searchParams.get("error"), "access_denied");
    assert.equal(target.searchParams.get("state"), "state-123");
    assert.equal(target.searchParams.has("code"), false);
    assert.equal(store.tables.authRequests.get(requestId)?.status, "denied");
  });

  it("answers each request once", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const consent = createMcpConsentStore(store);

    const approved = await startRequest(store, client, pkce().challenge);
    await consent.approveMcpConnection({ requestId: approved, approverUid: OPERATOR_UID, now: NOW });
    const denied = await startRequest(store, client, pkce().challenge);
    await consent.denyMcpConnection({ requestId: denied, now: NOW });

    for (const requestId of [approved, denied]) {
      for (const run of [
        () => consent.describeMcpConnection({ requestId, now: NOW }),
        () => consent.approveMcpConnection({ requestId, approverUid: OPERATOR_UID, now: NOW }),
        () => consent.denyMcpConnection({ requestId, now: NOW }),
      ]) {
        assert.equal((await httpsErrorOf(run)).code, "not-found");
      }
    }
  });

  it("stops answering after ten minutes, and for ids it never issued", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const requestId = await startRequest(store, client, pkce().challenge);
    const consent = createMcpConsentStore(store);
    const expired = later(10 * 60_000);

    assert.equal(
      (await httpsErrorOf(() => consent.describeMcpConnection({ requestId, now: expired }))).code,
      "not-found",
    );
    assert.equal(
      (
        await httpsErrorOf(() =>
          consent.approveMcpConnection({ requestId, approverUid: OPERATOR_UID, now: expired }),
        )
      ).code,
      "not-found",
    );
    assert.equal(
      (
        await httpsErrorOf(() =>
          consent.describeMcpConnection({ requestId: "n".repeat(43), now: NOW }),
        )
      ).code,
      "not-found",
    );
  });
});

describe("token exchange: authorization code", () => {
  it("issues a bearer pair for the approver, and keeps only digests", async () => {
    const store = createMemoryMcpOAuthStore();
    const { requestId, tokens } = await connect(store);
    const request = store.tables.authRequests.get(requestId);
    const grant = store.tables.grants.get(request?.grantId ?? "");

    assert.equal(tokens.token_type, "Bearer");
    assert.equal(tokens.expires_in, 3600);
    assert.equal(tokens.scope, "crm");
    assert.match(tokens.access_token, /^sca_[A-Za-z0-9_-]{43}$/);
    assert.match(tokens.refresh_token, /^scr_[A-Za-z0-9_-]{43}$/);
    assert.equal(request?.status, "used");
    assert.equal(grant?.uid, OPERATOR_UID);
    assert.equal(grant?.revokedAt, null);
    assert.ok(store.tables.tokens.has(hashSecret(tokens.access_token)));
    assert.ok(store.tables.tokens.has(hashSecret(tokens.refresh_token)));
    const everything = JSON.stringify([...store.tables.tokens.entries()]);
    assert.equal(everything.includes(tokens.access_token), false);
    assert.equal(everything.includes(tokens.refresh_token), false);
  });

  it("revokes what a code produced when the code is replayed", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, code, verifier, tokens } = await connect(store);
    assert.ok(await verify(store, tokens.access_token));

    const error = await oauthErrorOf(() => exchange(store, codeExchange(client, code, verifier)));

    assert.equal(error.code, "invalid_grant");
    assert.equal(await verify(store, tokens.access_token), null);
    assert.equal([...store.tables.grants.values()][0]?.revokedReason, "code_replayed");
  });

  it("burns a proven code on a wrong verifier, so it cannot be retried", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const { verifier, challenge } = pkce();
    const code = await approveRequest(store, await startRequest(store, client, challenge));

    for (const wrong of [pkce().verifier, "short", `${verifier}\n`]) {
      const error = await oauthErrorOf(() => exchange(store, codeExchange(client, code, wrong)));
      assert.equal(error.code, "invalid_grant");
    }
    const retry = await oauthErrorOf(() => exchange(store, codeExchange(client, code, verifier)));
    assert.equal(retry.code, "invalid_grant");
    assert.equal(store.tables.grants.size, 0);
  });

  it("burns a proven code on a redirect mismatch, expiry or wrong resource", async () => {
    const cases: Array<[Record<string, string>, Date, string]> = [
      [{ redirect_uri: LOOPBACK }, NOW, "invalid_grant"],
      [{}, later(2 * 60_000), "invalid_grant"],
      [{ resource: "https://evil.example/mcp" }, NOW, "invalid_target"],
    ];
    for (const [extra, now, errorCode] of cases) {
      const store = createMemoryMcpOAuthStore();
      const client = await registerClient(store);
      const { verifier, challenge } = pkce();
      const code = await approveRequest(store, await startRequest(store, client, challenge));

      const error = await oauthErrorOf(() =>
        exchange(store, codeExchange(client, code, verifier, extra), { now }),
      );
      assert.equal(error.code, errorCode, `for ${JSON.stringify(extra)}`);
      const retry = await oauthErrorOf(() => exchange(store, codeExchange(client, code, verifier)));
      assert.equal(retry.code, "invalid_grant");
    }
  });

  it("leaves a code untouched when the caller cannot prove it holds it", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const intruder = await registerClient(store);
    const { verifier, challenge } = pkce();
    const code = await approveRequest(store, await startRequest(store, client, challenge));
    const [requestId] = code.split(".");

    const attempts = [
      () => exchange(store, codeExchange(intruder, code, verifier)),
      () => exchange(store, codeExchange(client, `${requestId}.${"g".repeat(43)}`, verifier)),
      () => exchange(store, codeExchange(client, "not-a-code", verifier)),
    ];
    for (const attempt of attempts) {
      assert.equal((await oauthErrorOf(attempt)).code, "invalid_grant");
    }

    const tokens = await exchange(store, codeExchange(client, code, verifier));
    assert.ok(tokens.access_token);
  });

  it("refuses a code for a request that was never approved", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const { verifier, challenge } = pkce();
    const requestId = await startRequest(store, client, challenge);

    const error = await oauthErrorOf(() =>
      exchange(store, codeExchange(client, `${requestId}.${"a".repeat(43)}`, verifier)),
    );
    assert.equal(error.code, "invalid_grant");
    assert.equal(store.tables.authRequests.get(requestId)?.status, "pending");
  });

  it("names the missing parameter", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const full = codeExchange(client, "a.b", "v");

    for (const key of ["code", "redirect_uri", "code_verifier"] as const) {
      const body: Record<string, string> = { ...full };
      delete body[key];
      const error = await oauthErrorOf(() => exchange(store, body));
      assert.equal(error.code, "invalid_request");
      assert.match(error.description, new RegExp(key));
    }
  });

  it("refuses repeated, nested and unknown grant parameters", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);

    const repeated = await oauthErrorOf(() =>
      exchange(store, { grant_type: ["authorization_code", "refresh_token"], client_id: client.clientId }),
    );
    assert.equal(repeated.code, "invalid_request");
    const nested = await oauthErrorOf(() => exchange(store, { grant_type: "authorization_code", code: { a: 1 } }));
    assert.equal(nested.code, "invalid_request");
    const missing = await oauthErrorOf(() => exchange(store, { client_id: client.clientId }));
    assert.equal(missing.code, "invalid_request");
    const unknown = await oauthErrorOf(() =>
      exchange(store, { grant_type: "client_credentials", client_id: client.clientId }),
    );
    assert.equal(unknown.code, "unsupported_grant_type");
  });
});

describe("client authentication at the token endpoint", () => {
  function basic(id: string, secret: string): string {
    return `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64")}`;
  }

  async function confidential(store: MemoryMcpOAuthStore) {
    const client = await registerClient(store, { token_endpoint_auth_method: "client_secret_basic" });
    const { verifier, challenge } = pkce();
    const code = await approveRequest(store, await startRequest(store, client, challenge));
    const secret = client.clientSecret ?? assert.fail("expected a secret");
    return { client, code, verifier, secret };
  }

  it("accepts the secret in the header or in the body", async () => {
    for (const where of ["header", "body"] as const) {
      const store = createMemoryMcpOAuthStore();
      const { client, code, verifier, secret } = await confidential(store);
      const body = codeExchange(client, code, verifier);
      const tokens =
        where === "header"
          ? await exchange(store, { ...body, client_id: undefined }, { authorization: basic(client.clientId, secret) })
          : await exchange(store, { ...body, client_secret: secret });
      assert.ok(tokens.access_token, where);
    }
  });

  it("gives every failed client proof the same 401", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, code, verifier, secret } = await confidential(store);
    const publicClient = await registerClient(store);
    const body = codeExchange(client, code, verifier);

    const failures: Array<[unknown, string | undefined]> = [
      [body, undefined],
      [{ ...body, client_secret: "wrong" }, undefined],
      [{ ...body, client_secret: secret.toUpperCase() }, undefined],
      [body, basic(client.clientId, "wrong")],
      [body, basic("n".repeat(43), secret)],
      [{ ...body, client_id: publicClient.clientId }, basic(client.clientId, secret)],
      [body, "Basic not-base64!"],
      [body, `Basic ${Buffer.from("no-separator").toString("base64")}`],
      [body, "Bearer sca_token"],
      [{ ...body, client_id: "unknown".padEnd(43, "x") }, undefined],
      [{ ...body, client_id: publicClient.clientId, client_secret: "anything" }, undefined],
    ];
    for (const [request, authorization] of failures) {
      const error = await oauthErrorOf(() => exchange(store, request, { authorization }));
      assert.equal(error.status, 401, `for ${JSON.stringify([request, authorization])}`);
      assert.equal(error.code, "invalid_client");
      assert.equal(error.description, "Client authentication failed.");
    }

    // Nothing above spent the code.
    assert.ok((await exchange(store, { ...body, client_secret: secret })).access_token);
  });

  it("refuses two authentication methods at once", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, code, verifier, secret } = await confidential(store);

    const error = await oauthErrorOf(() =>
      exchange(
        store,
        { ...codeExchange(client, code, verifier), client_secret: secret },
        { authorization: basic(client.clientId, secret) },
      ),
    );
    assert.equal(error.code, "invalid_request");
  });
});

describe("token exchange: refresh", () => {
  function refresh(client: Client, refreshToken: string, extra: Record<string, string> = {}) {
    return { grant_type: "refresh_token", refresh_token: refreshToken, client_id: client.clientId, ...extra };
  }

  it("rotates: a new pair, the old refresh token marked, the old access token still valid", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, tokens } = await connect(store);

    const next = await exchange(store, refresh(client, tokens.refresh_token), { now: later(60_000) });

    assert.notEqual(next.access_token, tokens.access_token);
    assert.notEqual(next.refresh_token, tokens.refresh_token);
    assert.equal(
      store.tables.tokens.get(hashSecret(tokens.refresh_token))?.rotatedAt?.getTime(),
      later(60_000).getTime(),
    );
    assert.ok(await verify(store, next.access_token));
    assert.ok(await verify(store, tokens.access_token));
  });

  it("revokes the grant when a rotated refresh token comes back later", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, tokens } = await connect(store);
    const next = await exchange(store, refresh(client, tokens.refresh_token));

    const error = await oauthErrorOf(() =>
      exchange(store, refresh(client, tokens.refresh_token), { now: later(31_000) }),
    );

    assert.equal(error.code, "invalid_grant");
    assert.equal(await verify(store, next.access_token), null);
    const refused = await oauthErrorOf(() => exchange(store, refresh(client, next.refresh_token)));
    assert.equal(refused.code, "invalid_grant");
    assert.equal([...store.tables.grants.values()][0]?.revokedReason, "refresh_reused");
  });

  it("refuses without revoking when two refreshes race", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, tokens } = await connect(store);
    const next = await exchange(store, refresh(client, tokens.refresh_token));

    const error = await oauthErrorOf(() =>
      exchange(store, refresh(client, tokens.refresh_token), { now: later(1_000) }),
    );

    assert.equal(error.code, "invalid_grant");
    assert.ok(await verify(store, next.access_token));
  });

  it("refuses an expired, foreign, wrong-kind or revoked refresh token", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, tokens } = await connect(store);
    const other = await registerClient(store);

    const refusals: Array<[unknown, Date]> = [
      [refresh(client, tokens.refresh_token), later(30 * 86_400_000)],
      [refresh(other, tokens.refresh_token), NOW],
      [refresh(client, tokens.access_token), NOW],
      [refresh(client, `scr_${"z".repeat(43)}`), NOW],
      [refresh(client, "scr_short"), NOW],
    ];
    for (const [body, now] of refusals) {
      assert.equal((await oauthErrorOf(() => exchange(store, body, { now }))).code, "invalid_grant");
    }

    const resource = await oauthErrorOf(() =>
      exchange(store, refresh(client, tokens.refresh_token, { resource: "https://evil.example/mcp" })),
    );
    assert.equal(resource.code, "invalid_target");

    const [grantId, grant] = [...store.tables.grants.entries()][0];
    store.tables.grants.set(grantId, { ...grant, revokedAt: NOW, revokedReason: "code_replayed" });
    assert.equal(
      (await oauthErrorOf(() => exchange(store, refresh(client, tokens.refresh_token)))).code,
      "invalid_grant",
    );
  });
});

describe("bearer verification", () => {
  it("returns the approver, the live claims and the client", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, tokens } = await connect(store);
    const operator = lookupAs();

    const caller = await verifyMcpAccessToken({
      authorization: `bearer  ${tokens.access_token}`,
      now: NOW,
      store,
      lookupOperator: operator.lookup,
      operatorEmails: OPERATOR_EMAILS,
    });

    assert.deepEqual(caller, { uid: OPERATOR_UID, token: OPERATOR_CLAIMS, clientId: client.clientId });
    assert.deepEqual(operator.calls, [OPERATOR_UID]);
  });

  it("re-runs the operator gate on every request", async () => {
    const store = createMemoryMcpOAuthStore();
    const { tokens } = await connect(store);

    const revoked: Array<Record<string, unknown> | null> = [
      null,
      { ...OPERATOR_CLAIMS, crmAdmin: false },
      { ...OPERATOR_CLAIMS, crmAdmin: "true" },
      { ...OPERATOR_CLAIMS, email_verified: false },
      { ...OPERATOR_CLAIMS, email: "someone@example.com" },
    ];
    for (const claims of revoked) {
      assert.equal(await verify(store, tokens.access_token, { claims }), null, JSON.stringify(claims));
    }
  });

  it("refuses an expired, unknown or wrong-kind token, and a malformed header", async () => {
    const store = createMemoryMcpOAuthStore();
    const { tokens } = await connect(store);

    assert.equal(await verify(store, tokens.access_token, { now: later(3_600_000) }), null);
    for (const authorization of [
      undefined,
      "",
      tokens.access_token,
      `Basic ${tokens.access_token}`,
      `Bearer ${tokens.refresh_token}`,
      `Bearer sca_${"q".repeat(43)}`,
      `Bearer ${tokens.access_token} extra`,
      `Bearer ${tokens.access_token}\n`,
    ]) {
      const caller = await verifyMcpAccessToken({
        authorization,
        now: NOW,
        store,
        lookupOperator: lookupAs().lookup,
        operatorEmails: OPERATOR_EMAILS,
      });
      assert.equal(caller, null, JSON.stringify(authorization));
    }
  });

  it("lets a failed Auth lookup surface as an error, not as a revoked connection", async () => {
    const store = createMemoryMcpOAuthStore();
    const { tokens } = await connect(store);

    await assert.rejects(
      verifyMcpAccessToken({
        authorization: `Bearer ${tokens.access_token}`,
        now: NOW,
        store,
        lookupOperator: async () => {
          throw new Error("auth unavailable");
        },
        operatorEmails: OPERATOR_EMAILS,
      }),
      /auth unavailable/,
    );
  });
});

describe("metadata", () => {
  it("points the protected resource at this issuer", () => {
    assert.deepEqual(protectedResourceMetadata(ENDPOINTS, "SimplCRM"), {
      resource: `${ORIGIN}/mcp`,
      authorization_servers: [ORIGIN],
      scopes_supported: ["crm"],
      bearer_methods_supported: ["header"],
      resource_name: "SimplCRM",
    });
  });

  it("advertises S256 only, and every endpoint under the one origin", () => {
    const metadata = authorizationServerMetadata(ENDPOINTS);

    assert.equal(metadata.issuer, ORIGIN);
    assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(metadata.response_types_supported, ["code"]);
    for (const key of ["authorization_endpoint", "token_endpoint", "registration_endpoint"]) {
      assert.ok(String(metadata[key]).startsWith(`${ORIGIN}/oauth/`), key);
    }
  });
});

describe("expiry", () => {
  const DAY_MS = 86_400_000;

  it("gives a client that never connects one day", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    const stored = store.tables.clients.get(client.clientId);
    assert.equal(stored?.grantedAt, null);
    assert.equal(stored?.expiresAt.getTime(), later(DAY_MS).getTime());
  });

  it("keeps a grant and its client for thirty days from the last use", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, tokens } = await connect(store);
    const [grantId, grant] = [...store.tables.grants.entries()][0];
    assert.equal(grant.expiresAt.getTime(), later(30 * DAY_MS).getTime());
    assert.equal(store.tables.clients.get(client.clientId)?.grantedAt?.getTime(), NOW.getTime());
    assert.equal(store.tables.clients.get(client.clientId)?.expiresAt.getTime(), later(30 * DAY_MS).getTime());

    const usedAt = later(10 * DAY_MS);
    await exchange(
      store,
      { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.clientId },
      { now: usedAt },
    );
    const renewed = new Date(usedAt.getTime() + 30 * DAY_MS).getTime();
    assert.equal(store.tables.grants.get(grantId)?.expiresAt.getTime(), renewed);
    assert.equal(store.tables.clients.get(client.clientId)?.expiresAt.getTime(), renewed);
  });
});

describe("registration cap", () => {
  it("refuses with 429 once too many clients registered in the last hour went unapproved", async () => {
    const store = createMemoryMcpOAuthStore();
    for (let index = 0; index < MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR; index += 1) {
      await registerClient(store);
    }
    const error = await oauthErrorOf(() => registerClient(store));
    assert.equal(error.status, 429);
    assert.equal(error.code, "temporarily_unavailable");
    assert.equal(store.tables.clients.size, MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR);
  });

  it("does not count approved clients or registrations older than an hour", async () => {
    const store = createMemoryMcpOAuthStore();
    for (let index = 0; index < MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR - 1; index += 1) {
      await connect(store);
    }
    for (let index = 0; index < MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR - 1; index += 1) {
      await registerClient(store);
    }
    // Every unapproved one moves back past the hour.
    for (const [clientId, client] of store.tables.clients) {
      if (client.grantedAt === null) {
        store.tables.clients.set(clientId, { ...client, cappedAt: later(-3_600_001) });
      }
    }
    await registerClient(store);
  });

  it("never locks out a client that registers only built-in callbacks", async () => {
    const store = createMemoryMcpOAuthStore();
    for (let index = 0; index < MAX_UNAPPROVED_REGISTRATIONS_PER_HOUR; index += 1) {
      await registerClient(store);
    }
    assert.equal((await oauthErrorOf(() => registerClient(store))).status, 429);

    const claude = await registerClient(store, { redirect_uris: [CLAUDE] });
    const cursor = await registerClient(store, { redirect_uris: ["https://www.cursor.com/agents/mcp/oauth/callback"] });
    assert.equal(store.tables.clients.get(claude.clientId)?.cappedAt, null);
    assert.equal(store.tables.clients.get(cursor.clientId)?.cappedAt, null);
    // A loopback address alongside a built-in one is still capped.
    assert.equal((await oauthErrorOf(() => registerClient(store, { redirect_uris: [CLAUDE, LOOPBACK] }))).status, 429);
  });
});

describe("open requests per client", () => {
  it("refuses a further request, back to the client, once five are open, and allows one when they expire", async () => {
    const store = createMemoryMcpOAuthStore();
    const client = await registerClient(store);
    for (let index = 0; index < MAX_OPEN_REQUESTS_PER_CLIENT; index += 1) {
      await startRequest(store, client, pkce().challenge);
    }
    const refused = await startMcpAuthorization({
      query: authorizeQuery(client, pkce().challenge),
      now: NOW,
      store,
      endpoints: ENDPOINTS,
    });
    assert.equal(refused.kind, "redirect");
    const target = new URL(refused.kind === "redirect" ? refused.location : "");
    assert.equal(`${target.origin}${target.pathname}`, CLAUDE);
    assert.equal(target.searchParams.get("error"), "temporarily_unavailable");
    assert.equal(target.searchParams.get("state"), "state-123");
    assert.equal(store.tables.authRequests.size, MAX_OPEN_REQUESTS_PER_CLIENT);

    const afterExpiry = await startMcpAuthorization({
      query: authorizeQuery(client, pkce().challenge),
      now: later(10 * 60_000 + 1),
      store,
      endpoints: ENDPOINTS,
    });
    assert.equal(new URL(afterExpiry.kind === "redirect" ? afterExpiry.location : "").pathname, "/connect");
    assert.equal(store.tables.clients.get(client.clientId)?.openRequestExpiries.length, 1);
  });

  it("counts each client on its own", async () => {
    const store = createMemoryMcpOAuthStore();
    const first = await registerClient(store);
    for (let index = 0; index < MAX_OPEN_REQUESTS_PER_CLIENT; index += 1) {
      await startRequest(store, first, pkce().challenge);
    }
    await startRequest(store, await registerClient(store), pkce().challenge);
  });
});

describe("connected agents", () => {
  it("lists live connections newest first, with the name the app gave and no secret", async () => {
    const store = createMemoryMcpOAuthStore();
    await connect(store, await registerClient(store, { client_name: "First agent" }));
    const second = await registerClient(store, { client_name: "Second agent" });
    const { verifier, challenge } = pkce();
    const requestId = await startRequest(store, second, challenge);
    const { redirectUrl } = await createMcpConsentStore(store).approveMcpConnection({
      requestId,
      approverUid: OPERATOR_UID,
      now: later(60_000),
    });
    const code = new URL(redirectUrl).searchParams.get("code") ?? "";
    await exchange(store, codeExchange(second, code, verifier), { now: later(60_000) });

    const view = await createMcpConsentStore(store).listMcpConnections({ now: later(120_000) });
    assert.deepEqual(
      view.connections.map((connection) => connection.clientName),
      ["Second agent", "First agent"],
    );
    assert.equal(view.truncated, false);
    assert.deepEqual(Object.keys(view.connections[0]).sort(), [
      "clientName",
      "connectedAt",
      "expiresAt",
      "grantId",
      "lastRefreshedAt",
    ]);
  });

  it("leaves out revoked and lapsed connections", async () => {
    const store = createMemoryMcpOAuthStore();
    await connect(store);
    const consent = createMcpConsentStore(store);
    assert.equal((await consent.listMcpConnections({ now: later(31 * 86_400_000) })).connections.length, 0);
    const [grantId] = [...store.tables.grants.keys()];
    await consent.revokeMcpConnection({ grantId, now: NOW });
    assert.equal((await consent.listMcpConnections({ now: NOW })).connections.length, 0);
  });

  it("revokes a connection: the grant is marked, its tokens are gone and stop working", async () => {
    const store = createMemoryMcpOAuthStore();
    const { client, tokens } = await connect(store);
    const other = await connect(store);
    const [grantId] = [...store.tables.grants.keys()];

    const result = await createMcpConsentStore(store).revokeMcpConnection({ grantId, now: later(1_000) });

    assert.deepEqual(result, { grantId, changed: true, changedAt: later(1_000).toISOString() });
    assert.equal(store.tables.grants.get(grantId)?.revokedReason, "operator_revoked");
    assert.equal([...store.tables.tokens.values()].some((token) => token.grantId === grantId), false);
    assert.equal(await verify(store, tokens.access_token), null);
    const refused = await oauthErrorOf(() =>
      exchange(store, { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.clientId }),
    );
    assert.equal(refused.code, "invalid_grant");
    // Another connection is untouched.
    assert.ok(await verify(store, other.tokens.access_token));
  });

  it("answers a second revoke as unchanged and an unknown id as not found", async () => {
    const store = createMemoryMcpOAuthStore();
    await connect(store);
    const [grantId] = [...store.tables.grants.keys()];
    const consent = createMcpConsentStore(store);
    await consent.revokeMcpConnection({ grantId, now: NOW });
    assert.equal((await consent.revokeMcpConnection({ grantId, now: NOW })).changed, false);
    const error = await httpsErrorOf(() => consent.revokeMcpConnection({ grantId: "g".repeat(43), now: NOW }));
    assert.equal(error.code, "not-found");
  });
});

/**
 * The MCP server's HTTP surface, route by route.
 *
 * The block that matters most is `/mcp` without a valid token: a 401 that says
 * where to authenticate and nothing else, whatever the body, with no CRM
 * dependency touched. It is the HTTP twin of the dispatcher's "authorization
 * runs before the request is parsed".
 *
 *   cd functions && npm run build && node --test lib/crm/mcp-http.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { URL } from "node:url";

import { connectedOperator, FIXTURE_NOW, OPERATOR_CLAIMS, recordingCrm, SERVER_INFO } from "./mcp-fixtures";
import { handleMcpHttp, type McpHttpDependencies, type McpHttpRequest } from "./mcp-http";
import { createMemoryMcpOAuthStore } from "./mcp-memory-store";
import type { McpOAuthStore } from "./mcp-oauth";

const ORIGIN = "https://crm.example.com";

function dependencies(
  overrides: Partial<McpHttpDependencies> = {},
): McpHttpDependencies & { logged: Array<[string, Record<string, unknown>]>; crmCalls: unknown[] } {
  const logged: Array<[string, Record<string, unknown>]> = [];
  const crm = recordingCrm();
  return {
    origin: ORIGIN,
    extraRedirectUris: [],
    store: createMemoryMcpOAuthStore(),
    lookupOperator: async () => OPERATOR_CLAIMS,
    crm: crm.dependencies,
    serverInfo: SERVER_INFO,
    log: (event, fields) => logged.push([event, fields]),
    logged,
    crmCalls: crm.calls,
    ...overrides,
  };
}

function request(overrides: Partial<McpHttpRequest>): McpHttpRequest {
  return { method: "GET", path: "/", headers: {}, query: {}, body: undefined, ...overrides };
}

function send(req: Partial<McpHttpRequest>, deps: McpHttpDependencies = dependencies()) {
  return handleMcpHttp(request(req), deps, FIXTURE_NOW);
}

function jsonOf(body: string | null): Record<string, unknown> {
  assert.ok(body !== null);
  return JSON.parse(body) as Record<string, unknown>;
}

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
};

describe("discovery", () => {
  it("serves protected resource metadata at both addresses", async () => {
    for (const path of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-protected-resource/mcp/",
    ]) {
      const response = await send({ path });
      assert.equal(response.status, 200, path);
      assert.equal(jsonOf(response.body).resource, `${ORIGIN}/mcp`);
      assert.equal(response.headers["Content-Type"], "application/json");
    }
  });

  it("serves authorization server metadata at the root", async () => {
    const response = await send({ path: "/.well-known/oauth-authorization-server" });
    assert.equal(jsonOf(response.body).issuer, ORIGIN);
  });

  it("answers other well-known paths with a JSON 404, not the web app shell", async () => {
    for (const path of ["/.well-known/openid-configuration", "/.well-known/security.txt", "/other"]) {
      const response = await send({ path });
      assert.equal(response.status, 404, path);
      assert.deepEqual(jsonOf(response.body), { error: "not_found" });
    }
  });

  it("allows only the method each route takes", async () => {
    const cases: Array<[string, string, string]> = [
      ["POST", "/.well-known/oauth-protected-resource", "GET"],
      ["PUT", "/.well-known/oauth-authorization-server", "GET"],
      ["GET", "/oauth/register", "POST"],
      ["POST", "/oauth/authorize", "GET"],
      ["GET", "/oauth/token", "POST"],
      ["GET", "/mcp", "POST"],
      ["DELETE", "/mcp", "POST"],
      ["PUT", "/mcp", "POST"],
    ];
    for (const [method, path, allow] of cases) {
      const response = await send({ method, path });
      assert.equal(response.status, 405, `${method} ${path}`);
      assert.equal(response.headers.Allow, allow);
    }
  });
});

describe("/mcp without a valid token", () => {
  const BODIES: unknown[] = [
    INITIALIZE,
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "crm_today" } },
    "not json at all",
    undefined,
  ];

  it("answers 401 naming the resource metadata, whatever the body", async () => {
    for (const body of BODIES) {
      const deps = dependencies();
      const response = await send({ method: "POST", path: "/mcp", body }, deps);

      assert.equal(response.status, 401);
      assert.equal(
        response.headers["WWW-Authenticate"],
        `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="crm"`,
      );
      assert.deepEqual(jsonOf(response.body), { error: "unauthorized" });
      assert.deepEqual(deps.crmCalls, []);
    }
  });

  it("marks a presented but invalid token as invalid_token", async () => {
    for (const authorization of ["Bearer sca_" + "x".repeat(43), "Bearer nonsense", "Basic abc"]) {
      const deps = dependencies();
      const response = await send(
        { method: "POST", path: "/mcp", headers: { authorization }, body: INITIALIZE },
        deps,
      );
      assert.equal(response.status, 401);
      assert.match(response.headers["WWW-Authenticate"], /^Bearer error="invalid_token"/);
      assert.deepEqual(deps.crmCalls, []);
    }
  });

  it("refuses a valid token once the operator loses the claim", async () => {
    const { store, tokens } = await connectedOperator(ORIGIN);
    const deps = dependencies({
      store,
      lookupOperator: async () => ({ ...OPERATOR_CLAIMS, crmAdmin: false }),
    });
    const response = await send(
      {
        method: "POST",
        path: "/mcp",
        headers: { authorization: `Bearer ${tokens.access_token}` },
        body: INITIALIZE,
      },
      deps,
    );
    assert.equal(response.status, 401);
  });
});

describe("/mcp with a valid token", () => {
  async function authorized(body: unknown, headers: Record<string, string> = {}) {
    const { store, tokens, clientId } = await connectedOperator(ORIGIN);
    const deps = dependencies({ store });
    const response = await send(
      {
        method: "POST",
        path: "/mcp",
        headers: { authorization: `Bearer ${tokens.access_token}`, ...headers },
        body,
      },
      deps,
    );
    return { response, deps, clientId };
  }

  it("initializes", async () => {
    const { response } = await authorized(INITIALIZE);
    assert.equal(response.status, 200);
    assert.equal((jsonOf(response.body).result as Record<string, unknown>).protocolVersion, "2025-06-18");
  });

  it("accepts a notification with an empty 202", async () => {
    const { response } = await authorized({ jsonrpc: "2.0", method: "notifications/initialized" });
    assert.equal(response.status, 202);
    assert.equal(response.body, null);
  });

  it("refuses a protocol version it does not speak", async () => {
    const { response } = await authorized(INITIALIZE, { "mcp-protocol-version": "2024-11-05" });
    assert.equal(response.status, 400);
  });

  it("logs each tool call by name and client, never its arguments or result", async () => {
    const { deps, clientId } = await authorized({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "crm_add_note", arguments: { accountId: "acct-1", body: "Secret plan" } },
    });

    assert.deepEqual(deps.logged, [
      ["crm.mcp.tool", { tool: "crm_add_note", failed: false, client: clientId }],
    ]);
    assert.equal(JSON.stringify(deps.logged).includes("Secret plan"), false);
    assert.equal(JSON.stringify(deps.logged).includes("acct-1"), false);
  });
});

describe("OAuth routes", () => {
  it("registers a client with 201", async () => {
    const response = await send({
      method: "POST",
      path: "/oauth/register",
      body: { redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] },
    });
    assert.equal(response.status, 201);
    assert.equal(typeof jsonOf(response.body).client_id, "string");
  });

  it("refuses a registration to an address outside the allowlist", async () => {
    const response = await send({
      method: "POST",
      path: "/oauth/register",
      body: { redirect_uris: ["https://evil.example/callback"] },
    });
    assert.equal(response.status, 400);
    assert.equal(jsonOf(response.body).error, "invalid_redirect_uri");
  });

  it("redirects a valid authorization request to the consent screen", async () => {
    const deps = dependencies();
    const registered = jsonOf(
      (
        await send(
          {
            method: "POST",
            path: "/oauth/register",
            body: { redirect_uris: ["http://localhost:4000/cb"], token_endpoint_auth_method: "none" },
          },
          deps,
        )
      ).body,
    );
    const response = await send(
      {
        path: "/oauth/authorize",
        query: {
          response_type: "code",
          client_id: registered.client_id,
          redirect_uri: "http://localhost:4000/cb",
          code_challenge: "c".repeat(43),
          code_challenge_method: "S256",
        },
      },
      deps,
    );

    assert.equal(response.status, 302);
    const target = new URL(response.headers.Location);
    assert.equal(`${target.origin}${target.pathname}`, `${ORIGIN}/connect`);
  });

  it("shows a refusal instead of redirecting for an unknown client", async () => {
    const response = await send({ path: "/oauth/authorize", query: { client_id: "nope" } });
    assert.equal(response.status, 400);
    assert.equal(response.headers.Location, undefined);
    assert.match(response.body ?? "", /not valid/);
  });

  it("answers a failed client proof with 401 and a Basic challenge", async () => {
    const response = await send({
      method: "POST",
      path: "/oauth/token",
      body: { grant_type: "authorization_code", client_id: "n".repeat(43) },
    });
    assert.equal(response.status, 401);
    assert.equal(response.headers["WWW-Authenticate"], 'Basic realm="SimplCRM"');
    assert.equal(jsonOf(response.body).error, "invalid_client");
  });

  it("never lets a token response be cached", async () => {
    const response = await send({ method: "POST", path: "/oauth/token", body: {} });
    assert.equal(response.headers["Cache-Control"], "no-store");
    assert.equal(response.headers.Pragma, "no-cache");
  });
});

describe("failures", () => {
  it("answers a store failure generically, and logs its kind", async () => {
    const broken: McpOAuthStore = {
      reads: () => {
        throw Object.assign(new Error("5 NOT_FOUND: crmAccounts/acct-secret-uid"), { code: 5 });
      },
      transaction: async () => {
        throw new Error("5 NOT_FOUND: crmMcpTokens/abc");
      },
      recentRegistrations: async () => {
        throw new Error("5 NOT_FOUND: crmMcpClients");
      },
      listUnrevokedGrants: async () => {
        throw new Error("5 NOT_FOUND: crmMcpGrants");
      },
      deleteTokensOfGrant: async () => {
        throw new Error("5 NOT_FOUND: crmMcpTokens");
      },
    };
    const deps = dependencies({ store: broken });
    const response = await send(
      { method: "POST", path: "/mcp", headers: { authorization: `Bearer sca_${"a".repeat(43)}` } },
      deps,
    );

    assert.equal(response.status, 500);
    assert.deepEqual(jsonOf(response.body), {
      error: "server_error",
      error_description: "Try again shortly.",
    });
    assert.equal(deps.logged[0]?.[0], "crm.mcp.failed");
    assert.deepEqual(deps.logged[0]?.[1], { route: "/mcp", kind: "Error", code: "5" });
    assert.doesNotMatch(JSON.stringify(deps.logged), /crm[A-Z]\w*\/|acct-secret-uid/);
  });
});

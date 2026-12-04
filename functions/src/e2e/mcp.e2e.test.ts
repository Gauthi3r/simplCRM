/**
 * The MCP server as an agent meets it: the official MCP SDK client against
 * the emulated `crmMcp`, reached through the Hosting rewrites in
 * `firebase.json` on the web app's origin. Discovery, dynamic registration,
 * authorisation with PKCE, the operator approving through `crmPortalApi`, the
 * token exchange, the tools, and revocation, all over real HTTP with the
 * production Firestore stores.
 *
 *   cd functions && npm run test:e2e
 */

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { URL, URLSearchParams } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

import type { CrmMcpConnectionsView, CrmMcpDecisionView, CrmMcpRevokeView } from "../crm/api-types";
import { EMULATOR_TEST_ORIGIN as ORIGIN } from "../emulator-config";
import {
  connect,
  createCustomer,
  ensureOperator,
  portal,
  signIn,
  skipUnlessEmulated,
  startHostingStandIn,
  stopServer,
  waitFor,
  OPERATOR_EMAIL,
} from "./harness";

const REDIRECT_URL = "http://localhost:53682/callback";
const CLIENT_NAME = "SimplCRM e2e agent";
const MCP_URL = new URL(`${ORIGIN}/mcp`);

const EIGHT_TOOLS = [
  "crm_add_follow_up",
  "crm_add_note",
  "crm_complete_follow_up",
  "crm_count_customers",
  "crm_get_customer",
  "crm_list_customers",
  "crm_status",
  "crm_today",
];

/** The part of an OAuth client a real agent keeps in its own store. */
class MemoryProvider implements OAuthClientProvider {
  client: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = "";
  authorizationUrl: URL | undefined;

  get redirectUrl(): string {
    return REDIRECT_URL;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: CLIENT_NAME,
      redirect_uris: [REDIRECT_URL],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.client;
  }

  saveClientInformation(information: OAuthClientInformationMixed): void {
    this.client = information;
  }

  tokens(): OAuthTokens | undefined {
    return this.saved;
  }

  saveTokens(tokens: OAuthTokens): void {
    this.saved = tokens;
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this.authorizationUrl = authorizationUrl;
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.verifier = codeVerifier;
  }

  codeVerifier(): string {
    return this.verifier;
  }
}

/** The JSON a tool answered with. */
function toolJson(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  assert.equal(result.isError, undefined, JSON.stringify(result.content));
  const content = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(content[0].text) as Record<string, unknown>;
}

/** A bare `initialize` request, as a client sends it first. */
function initializeBody(): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } },
  });
}

async function postMcp(authorization: string | undefined): ReturnType<typeof fetch> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (authorization !== undefined) {
    headers.Authorization = authorization;
  }
  return fetch(MCP_URL, { method: "POST", headers, body: initializeBody() });
}

describe("an agent connects over MCP, works, and is cut off", { skip: skipUnlessEmulated }, () => {
  let hosting: Server | undefined;
  let operatorToken = "";
  let customerUid = "";
  const provider = new MemoryProvider();
  let client: Client | undefined;

  before(async () => {
    hosting = await startHostingStandIn();
    await ensureOperator();
    operatorToken = await signIn(OPERATOR_EMAIL);
    customerUid = (await createCustomer("mcp", "Katherine Example")).uid;
    const { db } = await connect();
    await waitFor("the customer's record", async () =>
      (await db.doc(`crmAccounts/${customerUid}`).get()).exists ? true : undefined,
    );
  });

  after(async () => {
    await client?.close();
    await stopServer(hosting);
  });

  it("publishes discovery metadata on the web app's origin", async () => {
    const resource = await fetch(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
    assert.equal(resource.status, 200);
    const resourceMetadata = (await resource.json()) as Record<string, unknown>;
    assert.equal(resourceMetadata.resource, `${ORIGIN}/mcp`);
    assert.deepEqual(resourceMetadata.authorization_servers, [ORIGIN]);

    const server = await fetch(`${ORIGIN}/.well-known/oauth-authorization-server`);
    assert.equal(server.status, 200);
    const serverMetadata = (await server.json()) as Record<string, unknown>;
    assert.equal(serverMetadata.issuer, ORIGIN);
    assert.equal(serverMetadata.authorization_endpoint, `${ORIGIN}/oauth/authorize`);
    assert.equal(serverMetadata.token_endpoint, `${ORIGIN}/oauth/token`);
    assert.equal(serverMetadata.registration_endpoint, `${ORIGIN}/oauth/register`);
    assert.deepEqual(serverMetadata.code_challenge_methods_supported, ["S256"]);

    // Hosting sends every /.well-known/ path to the function, which answers
    // the ones it does not serve with a clean 404 rather than the web app.
    const openId = await fetch(`${ORIGIN}/.well-known/openid-configuration`);
    assert.equal(openId.status, 404);
    assert.deepEqual(await openId.json(), { error: "not_found" });
  });

  it("answers a request without a token with 401 and where to authorise", async () => {
    const anonymous = await postMcp(undefined);
    assert.equal(anonymous.status, 401);
    assert.equal(
      anonymous.headers.get("www-authenticate"),
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="crm"`,
    );

    const forged = await postMcp("Bearer not-a-token");
    assert.equal(forged.status, 401);
    assert.match(forged.headers.get("www-authenticate") ?? "", /^Bearer error="invalid_token"/);
  });

  it("discovers, registers and is sent to authorise with PKCE", async () => {
    const transport = new StreamableHTTPClientTransport(MCP_URL, { authProvider: provider });
    await assert.rejects(new Client({ name: "e2e", version: "1" }).connect(transport), UnauthorizedError);

    const clientId = provider.client?.client_id;
    assert.ok(clientId, "the SDK registered a client");
    const { db } = await connect();
    assert.ok((await db.doc(`crmMcpClients/${clientId}`).get()).exists, "the registration is stored");

    const authorizationUrl = provider.authorizationUrl;
    assert.ok(authorizationUrl, "the SDK built an authorisation URL");
    assert.equal(`${authorizationUrl.origin}${authorizationUrl.pathname}`, `${ORIGIN}/oauth/authorize`);
    assert.equal(authorizationUrl.searchParams.get("code_challenge_method"), "S256");
    assert.ok(authorizationUrl.searchParams.get("code_challenge"));
    assert.equal(authorizationUrl.searchParams.get("resource"), `${ORIGIN}/mcp`);
  });

  it("connects once the operator approves in the web app", async () => {
    const authorizationUrl = provider.authorizationUrl ?? assert.fail("no authorisation URL");

    // The browser's half: /oauth/authorize sends the operator to the consent screen.
    const toConsent = await fetch(authorizationUrl, { redirect: "manual" });
    assert.equal(toConsent.status, 302);
    const consent = new URL(toConsent.headers.get("location") ?? "");
    assert.equal(`${consent.origin}${consent.pathname}`, `${ORIGIN}/connect`);
    const requestId = consent.searchParams.get("request") ?? "";

    // The web app's half: Connect describes the request, the operator approves.
    const described = await portal<{ clientName: string | null; returnsTo: string }>(
      { operation: "describeMcpConnection", requestId },
      operatorToken,
    );
    assert.equal(described.clientName, CLIENT_NAME);
    const { redirectUrl } = await portal<CrmMcpDecisionView>({ operation: "approveMcpConnection", requestId }, operatorToken);
    const callback = new URL(redirectUrl);
    assert.equal(`${callback.origin}${callback.pathname}`, REDIRECT_URL);
    assert.equal(callback.searchParams.get("state"), authorizationUrl.searchParams.get("state"));

    const exchange = new StreamableHTTPClientTransport(MCP_URL, { authProvider: provider });
    await exchange.finishAuth(callback.searchParams.get("code") ?? "");
    assert.equal(provider.saved?.token_type, "Bearer");
    assert.ok(provider.saved?.refresh_token);

    client = new Client({ name: "e2e", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(MCP_URL, { authProvider: provider }));
    assert.equal(client.getServerVersion()?.name, "simplcrm");
    assert.match(client.getInstructions() ?? "", /An invented product used by the end-to-end suite\./);
  });

  it("lists exactly the eight tools", async () => {
    assert.ok(client);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), EIGHT_TOOLS);
  });

  it("answers crm_today", async () => {
    assert.ok(client);
    const today = toolJson(await client.callTool({ name: "crm_today", arguments: {} }));
    const recent = today.recent as Array<{ accountId: string; kind: string }>;
    assert.ok(recent.some((item) => item.accountId === customerUid && item.kind === "new_signup"));
  });

  it("adds a note that crm_get_customer then shows", async () => {
    assert.ok(client);
    const body = "Wants a call about seats for their team.";
    const added = toolJson(await client.callTool({ name: "crm_add_note", arguments: { accountId: customerUid, body } }));
    assert.equal(added.accountId, customerUid);

    const customer = toolJson(await client.callTool({ name: "crm_get_customer", arguments: { accountId: customerUid } }));
    const notes = customer.notes as Array<{ body: string }>;
    assert.ok(notes.some((note) => note.body === body), JSON.stringify(notes));
  });

  it("stops working once the operator revokes the connection", async () => {
    assert.ok(client);
    const tokens = provider.saved ?? assert.fail("no tokens");

    const { connections } = await portal<CrmMcpConnectionsView>({ operation: "listMcpConnections" }, operatorToken);
    const connection = connections.find((entry) => entry.clientName === CLIENT_NAME);
    assert.ok(connection, "the connection is listed in Settings");
    const revoked = await portal<CrmMcpRevokeView>(
      { operation: "revokeMcpConnection", grantId: connection.grantId },
      operatorToken,
    );
    assert.equal(revoked.changed, true);

    const withOldToken = await postMcp(`Bearer ${tokens.access_token}`);
    assert.equal(withOldToken.status, 401);
    assert.match(withOldToken.headers.get("www-authenticate") ?? "", /error="invalid_token"/);

    const refresh = await fetch(`${ORIGIN}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token ?? "",
        client_id: provider.client?.client_id ?? "",
      }).toString(),
    });
    assert.equal(refresh.status, 400);
    assert.equal(((await refresh.json()) as { error?: string }).error, "invalid_grant");

    await assert.rejects(client.callTool({ name: "crm_today", arguments: {} }));
    const after = await portal<CrmMcpConnectionsView>({ operation: "listMcpConnections" }, operatorToken);
    assert.ok(after.connections.every((entry) => entry.grantId !== connection.grantId));
  });
});

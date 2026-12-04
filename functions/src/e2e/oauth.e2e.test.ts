/**
 * The OAuth endpoints over raw HTTP, as a confidential client such as a web
 * agent uses them: registration with a client secret, `client_secret_basic`
 * at the token endpoint, refresh-token rotation, and a replayed code
 * withdrawing the connection. Each step runs through the Functions request
 * parsers and the production Firestore store, which the unit tests replace
 * with an in-memory one.
 *
 *   cd functions && npm run test:e2e
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { URL, URLSearchParams } from "node:url";

import type { CrmMcpConnectionsView, CrmMcpDecisionView } from "../crm/api-types";
import { EMULATOR_TEST_ORIGIN as ORIGIN } from "../emulator-config";
import {
  connect,
  ensureOperator,
  portal,
  postInitialize,
  signIn,
  skipUnlessEmulated,
  startHostingStandIn,
  stopServer,
  upsertUser,
  MCP_ENDPOINT,
  OPERATOR_EMAIL,
} from "./harness";

const REDIRECT_URI = "http://127.0.0.1:43110/oauth/callback";
const CLIENT_NAME = "SimplCRM e2e confidential client";

type Tokens = { access_token: string; refresh_token: string; token_type: string; expires_in: number };

function base64url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

async function postForm(
  path: string,
  fields: Record<string, string>,
  authorization?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (authorization !== undefined) {
    headers.Authorization = authorization;
  }
  const response = await fetch(`${ORIGIN}${path}`, {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("a confidential client through the OAuth endpoints", { skip: skipUnlessEmulated }, () => {
  let hosting: Server | undefined;
  let operatorToken = "";
  let clientId = "";
  let basic = "";
  let code = "";
  const verifier = base64url(randomBytes(48));
  let tokens: Tokens;

  before(async () => {
    hosting = await startHostingStandIn();
    await ensureOperator();
    operatorToken = await signIn(OPERATOR_EMAIL);
  });

  after(async () => {
    await stopServer(hosting);
  });

  it("registers with a client secret", async () => {
    const response = await fetch(`${ORIGIN}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: CLIENT_NAME,
        redirect_uris: [REDIRECT_URI],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "client_secret_basic",
      }),
    });
    assert.equal(response.status, 201);
    const registration = (await response.json()) as Record<string, unknown>;
    assert.equal(registration.token_endpoint_auth_method, "client_secret_basic");
    assert.equal(typeof registration.client_secret, "string");
    clientId = String(registration.client_id);
    // RFC 6749 §2.3.1: both halves form-encoded before they are joined.
    basic = `Basic ${Buffer.from(
      `${encodeURIComponent(clientId)}:${encodeURIComponent(String(registration.client_secret))}`,
    ).toString("base64")}`;
  });

  it("is approved by the operator and exchanges the code with HTTP Basic", async () => {
    const authorize = new URL(`${ORIGIN}/oauth/authorize`);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      code_challenge: base64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      state: "e2e-state",
      scope: "crm",
      resource: MCP_ENDPOINT,
    }).toString();
    const toConsent = await fetch(authorize, { redirect: "manual" });
    assert.equal(toConsent.status, 302, await toConsent.text());
    const requestId = new URL(toConsent.headers.get("location") ?? "").searchParams.get("request") ?? "";

    const { redirectUrl } = await portal<CrmMcpDecisionView>({ operation: "approveMcpConnection", requestId }, operatorToken);
    const callback = new URL(redirectUrl);
    assert.equal(callback.searchParams.get("state"), "e2e-state");
    code = callback.searchParams.get("code") ?? "";

    const exchange = await postForm(
      "/oauth/token",
      { grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, code_verifier: verifier, resource: MCP_ENDPOINT },
      basic,
    );
    assert.equal(exchange.status, 200, JSON.stringify(exchange.body));
    tokens = exchange.body as Tokens;
    assert.equal(tokens.token_type, "Bearer");

    const initialize = await postInitialize(`Bearer ${tokens.access_token}`);
    assert.equal(initialize.status, 200);
    const reply = (await initialize.json()) as { result?: { serverInfo?: { name?: string } } };
    assert.equal(reply.result?.serverInfo?.name, "simplcrm");
  });

  it("refuses the token endpoint without the client secret", async () => {
    const refused = await postForm("/oauth/token", { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId });
    assert.equal(refused.status, 401);
    assert.equal(refused.body.error, "invalid_client");
  });

  it("rotates the refresh token", async () => {
    const refreshed = await postForm("/oauth/token", { grant_type: "refresh_token", refresh_token: tokens.refresh_token }, basic);
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
    const next = refreshed.body as Tokens;
    assert.notEqual(next.refresh_token, tokens.refresh_token);
    assert.notEqual(next.access_token, tokens.access_token);
    tokens = next;
    assert.equal((await postInitialize(`Bearer ${tokens.access_token}`)).status, 200);
  });

  it("checks the operator's live Auth record on every request", async () => {
    const operator = await upsertUser(OPERATOR_EMAIL, { emailVerified: true, claims: null });
    try {
      assert.equal((await postInitialize(`Bearer ${tokens.access_token}`)).status, 401);
      const { auth } = await connect();
      await auth.setCustomUserClaims(operator.uid, { crmAdmin: true });
      await auth.updateUser(operator.uid, { disabled: true });
      assert.equal((await postInitialize(`Bearer ${tokens.access_token}`)).status, 401);
    } finally {
      const { auth } = await connect();
      await auth.updateUser(operator.uid, { disabled: false });
      await ensureOperator();
    }
    assert.equal((await postInitialize(`Bearer ${tokens.access_token}`)).status, 200);
  });

  it("withdraws the connection when the code is presented again", async () => {
    const replay = await postForm(
      "/oauth/token",
      { grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, code_verifier: verifier },
      basic,
    );
    assert.equal(replay.status, 400);
    assert.equal(replay.body.error, "invalid_grant");

    const cutOff = await postInitialize(`Bearer ${tokens.access_token}`);
    assert.equal(cutOff.status, 401);
    const { connections } = await portal<CrmMcpConnectionsView>({ operation: "listMcpConnections" }, operatorToken);
    assert.ok(connections.every((entry) => entry.clientName !== CLIENT_NAME));
  });
});

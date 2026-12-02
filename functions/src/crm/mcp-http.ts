/**
 * Every HTTP route of the CRM's MCP server, framework-free.
 *
 * `crmMcp` in `../index.ts` adapts the Functions request to `McpHttpRequest`
 * and writes back the `McpHttpResponse`; everything else is here, so the whole
 * surface can be tested without a server. Firebase Hosting rewrites these paths
 * on the portal's own origin to the function (`firebase.json`), which is what
 * makes the issuer, the resource and the consent screen one origin:
 *
 *   GET  /.well-known/oauth-protected-resource[/mcp]   RFC 9728
 *   GET  /.well-known/oauth-authorization-server       RFC 8414
 *   POST /oauth/register                               RFC 7591
 *   GET  /oauth/authorize                              → the portal's /connect
 *   POST /oauth/token                                  code and refresh grants
 *   POST /mcp                                          JSON-RPC, bearer only
 *
 * **On `/mcp`, authorization runs before the body is read**, for the reason
 * `./api` gives: a caller without a valid token learns nothing about which
 * methods or tools exist. It also means a malformed body from an anonymous
 * caller gets a 401, not a parse error.
 *
 * No CORS headers are sent. MCP clients call from their own servers or from a
 * local process, so a browser has no reason to call this, and the bearer
 * token is never a cookie a page could ride on.
 */

import type { CrmApiDependencies } from "./api";
import {
  authorizationServerMetadata,
  exchangeMcpToken,
  McpOAuthError,
  mcpEndpoints,
  protectedResourceMetadata,
  registerMcpClient,
  startMcpAuthorization,
  verifyMcpAccessToken,
  type McpOAuthStore,
  type McpOperatorLookup,
} from "./mcp-oauth";
import { handleMcpMessage, MCP_PROTOCOL_VERSIONS, type McpServerInfo } from "./mcp-protocol";
import { failureSummary } from "./text";

export type McpHttpRequest = {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  query: unknown;
  body: unknown;
};

export type McpHttpResponse = {
  status: number;
  headers: Record<string, string>;
  body: string | null;
};

export type McpHttpDependencies = {
  /** The web app's public origin (`config.mcp.origin`). */
  origin: string;
  /** OAuth redirect addresses allowed beyond the built-in ones (`config.mcp.extraRedirectUris`). */
  extraRedirectUris: readonly string[];
  store: McpOAuthStore;
  lookupOperator: McpOperatorLookup;
  crm: CrmApiDependencies;
  serverInfo: McpServerInfo;
  /**
   * Counts and opaque ids only. No tool arguments, no results, no account id:
   * the same rule as every other CRM log line.
   */
  log(event: string, fields: Record<string, string | number | boolean>): void;
};

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

function json(status: number, value: unknown, headers: Record<string, string> = {}): McpHttpResponse {
  return {
    status,
    headers: { "Content-Type": "application/json", ...NO_STORE, ...headers },
    body: JSON.stringify(value),
  };
}

function plain(status: number, text: string, headers: Record<string, string> = {}): McpHttpResponse {
  return {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE, ...headers },
    body: text,
  };
}

function methodNotAllowed(allow: string): McpHttpResponse {
  return plain(405, "Method not allowed.", { Allow: allow });
}

function header(request: McpHttpRequest, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  // Node joins repeated headers for most names, but not every framework does;
  // a repeated credential is ambiguous, so it counts as absent.
  return typeof value === "string" ? value : undefined;
}

function oauthFailure(error: McpOAuthError, realm: string): McpHttpResponse {
  const headers: Record<string, string> =
    // RFC 6749 §5.2: a 401 from the token endpoint names the scheme to use.
    error.status === 401
      ? { "WWW-Authenticate": `Basic realm="${realm.replace(/["\\]/g, "")}"` }
      : // The registration cap counts the last hour.
        error.status === 429
        ? { "Retry-After": "3600" }
        : {};
  return json(error.status, error.body(), headers);
}

async function handleMcp(
  request: McpHttpRequest,
  dependencies: McpHttpDependencies,
  now: Date,
): Promise<McpHttpResponse> {
  const endpoints = mcpEndpoints(dependencies.origin);

  if (request.method === "GET" || request.method === "DELETE") {
    // GET would open a server-to-client stream and DELETE would end a session;
    // a stateless server offers neither, and 405 is how the transport says so.
    return methodNotAllowed("POST");
  }
  if (request.method !== "POST") {
    return methodNotAllowed("POST");
  }

  // First, before the body or any other header is looked at.
  const authorization = header(request, "authorization");
  const caller = await verifyMcpAccessToken({
    authorization,
    now,
    store: dependencies.store,
    lookupOperator: dependencies.lookupOperator,
    operatorEmails: dependencies.crm.operatorEmails,
  });
  if (caller === null) {
    // RFC 6750 §3.1: no error code when no credentials were offered at all.
    const challenge =
      authorization === undefined
        ? `Bearer resource_metadata="${endpoints.resourceMetadata}", scope="crm"`
        : `Bearer error="invalid_token", error_description="Connect again.", resource_metadata="${endpoints.resourceMetadata}"`;
    return json(
      401,
      { error: authorization === undefined ? "unauthorized" : "invalid_token" },
      { "WWW-Authenticate": challenge },
    );
  }

  const version = header(request, "mcp-protocol-version");
  if (version !== undefined && !MCP_PROTOCOL_VERSIONS.some((supported) => supported === version)) {
    return json(400, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: `Unsupported MCP-Protocol-Version: ${version.slice(0, 32)}` },
    });
  }

  const outcome = await handleMcpMessage({
    message: request.body,
    caller,
    now,
    dependencies: dependencies.crm,
    serverInfo: dependencies.serverInfo,
    onToolCall: (tool, failed) =>
      dependencies.log("crm.mcp.tool", { tool, failed, client: caller.clientId }),
  });

  if (outcome.status === 202) {
    return { status: 202, headers: NO_STORE, body: null };
  }
  return json(outcome.status, outcome.body);
}

/** The request path without trailing slashes. */
function pathOf(request: McpHttpRequest): string {
  return request.path.length > 1 ? request.path.replace(/\/+$/, "") : request.path;
}

/** The routes a failure may name in a log; anything else is "other". */
const KNOWN_ROUTES: ReadonlySet<string> = new Set([
  "/mcp",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server",
  "/oauth/register",
  "/oauth/authorize",
  "/oauth/token",
]);

async function route(
  request: McpHttpRequest,
  dependencies: McpHttpDependencies,
  now: Date,
): Promise<McpHttpResponse> {
  const endpoints = mcpEndpoints(dependencies.origin);
  const path = pathOf(request);

  switch (path) {
    case "/mcp":
      return handleMcp(request, dependencies, now);

    case "/.well-known/oauth-protected-resource":
    case "/.well-known/oauth-protected-resource/mcp":
      return request.method === "GET"
        ? json(200, protectedResourceMetadata(endpoints, dependencies.serverInfo.title))
        : methodNotAllowed("GET");

    case "/.well-known/oauth-authorization-server":
      return request.method === "GET"
        ? json(200, authorizationServerMetadata(endpoints))
        : methodNotAllowed("GET");

    case "/oauth/register": {
      if (request.method !== "POST") {
        return methodNotAllowed("POST");
      }
      const registration = await registerMcpClient({
        body: request.body,
        now,
        store: dependencies.store,
        extraRedirectUris: dependencies.extraRedirectUris,
      });
      dependencies.log("crm.mcp.client_registered", {
        method: String(registration.token_endpoint_auth_method),
      });
      return json(201, registration);
    }

    case "/oauth/authorize": {
      if (request.method !== "GET") {
        return methodNotAllowed("GET");
      }
      const outcome = await startMcpAuthorization({
        query: request.query,
        now,
        store: dependencies.store,
        endpoints,
      });
      return outcome.kind === "redirect"
        ? { status: 302, headers: { Location: outcome.location, ...NO_STORE }, body: null }
        : plain(400, outcome.message);
    }

    case "/oauth/token": {
      if (request.method !== "POST") {
        return methodNotAllowed("POST");
      }
      const tokens = await exchangeMcpToken({
        body: request.body,
        authorization: header(request, "authorization"),
        now,
        store: dependencies.store,
      });
      return json(200, tokens);
    }

    default:
      // Includes every other `/.well-known/` path, which Hosting sends here
      // too, so that a client probing for OpenID configuration gets a clean 404
      // rather than the portal's HTML shell.
      return json(404, { error: "not_found" });
  }
}

export async function handleMcpHttp(
  request: McpHttpRequest,
  dependencies: McpHttpDependencies,
  now: Date,
): Promise<McpHttpResponse> {
  try {
    return await route(request, dependencies, now);
  } catch (error) {
    if (error instanceof McpOAuthError) {
      return oauthFailure(error, dependencies.serverInfo.title);
    }
    // A Firestore or Auth failure, or a bug. Logged for diagnosis by class
    // and code only, never the message: a tool call's failure can name a
    // customer document. Answered generically: the client has nothing to do
    // with the detail.
    const failure = failureSummary(error);
    dependencies.log("crm.mcp.failed", {
      route: KNOWN_ROUTES.has(pathOf(request)) ? pathOf(request) : "other",
      kind: failure.kind,
      code: failure.code ?? "none",
    });
    return json(500, { error: "server_error", error_description: "Try again shortly." });
  }
}

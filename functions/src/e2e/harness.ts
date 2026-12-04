/**
 * What the end-to-end suite needs to drive the emulated project: where each
 * emulator listens, an Admin SDK for setting up and observing state, signing
 * in through the Auth emulator, calling `crmPortalApi` as the web app does,
 * and a local stand-in for Firebase Hosting.
 *
 * The suite runs only inside `npm run test:e2e`, which starts the Auth,
 * Firestore and Functions emulators in the `demo-simplcrm-e2e` project. There
 * the functions load `../emulator-config` instead of `../config`. Under plain
 * `npm test` every e2e file skips.
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";

import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth, type Auth, type UserRecord } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { EMULATOR_TEST_CONFIG, EMULATOR_TEST_ORIGIN, EMULATOR_TEST_PROJECT } from "../emulator-config";

/**
 * False, or the reason to skip: the suite needs the emulators `npm run test:e2e`
 * starts. Keyed on the project id alone, so that inside that run a missing
 * emulator fails loudly in `connect` rather than skipping quietly.
 */
export const skipUnlessEmulated: false | string =
  process.env.GCLOUD_PROJECT === EMULATOR_TEST_PROJECT ? false : "needs the emulators: npm run test:e2e";

export const OPERATOR_EMAIL = EMULATOR_TEST_CONFIG.operatorEmails[0];
/** On the operator list, but set up in each test to fail one other check. */
export const LISTED_EMAIL = EMULATOR_TEST_CONFIG.operatorEmails[1];
export const PASSWORD = "e2e-password-not-secret";
export const REGION = EMULATOR_TEST_CONFIG.region;

type EmulatorAddress = { host: string; port: number };

function baseUrl(address: EmulatorAddress): string {
  const host = address.host.includes(":") ? `[${address.host}]` : address.host;
  return `http://${host}:${address.port}`;
}

export type Emulated = {
  auth: Auth;
  db: Firestore;
  /** `http://host:port` of the Auth emulator. */
  authUrl: string;
  /** `http://host:port/<project>/<region>`, under which every function is served. */
  functionsUrl: string;
  /** `http://host:port` of the Functions emulator itself. */
  functionsRoot: string;
};

let emulated: Emulated | null = null;

/** The running emulators, read from the hub, and an Admin SDK pointed at them. */
export async function connect(): Promise<Emulated> {
  if (emulated !== null) {
    return emulated;
  }
  const hub = process.env.FIREBASE_EMULATOR_HUB;
  assert.ok(hub, "FIREBASE_EMULATOR_HUB is not set");
  const listing = (await (await fetch(`http://${hub}/emulators`)).json()) as Record<string, EmulatorAddress>;
  for (const name of ["auth", "firestore", "functions"]) {
    assert.ok(listing[name], `the ${name} emulator is not running`);
  }
  // The Admin SDK finds the Auth and Firestore emulators through the
  // variables emulators:exec sets.
  const app = getApps()[0] ?? initializeApp({ projectId: EMULATOR_TEST_PROJECT });
  const functionsRoot = baseUrl(listing.functions);
  emulated = {
    auth: getAuth(app),
    db: getFirestore(app),
    authUrl: baseUrl(listing.auth),
    functionsUrl: `${functionsRoot}/${EMULATOR_TEST_PROJECT}/${REGION}`,
    functionsRoot,
  };
  return emulated;
}

/** Polls until `probe` returns something other than undefined, or fails after `timeoutMs`. */
export async function waitFor<T>(
  description: string,
  probe: () => Promise<T | undefined>,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  for (;;) {
    try {
      const value = await probe();
      if (value !== undefined) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${description}`, { cause: lastError });
    }
    await delay(250);
  }
}

/** A new address on example.com, unique to this run. */
export function uniqueEmail(label: string): string {
  return `${label}-${randomUUID().slice(0, 8)}@example.com`;
}

/** A customer: an Auth user whose address is not on the operator list. */
export async function createCustomer(label: string, displayName: string): Promise<UserRecord> {
  const { auth } = await connect();
  return auth.createUser({ email: uniqueEmail(label), password: PASSWORD, displayName, emailVerified: true });
}

/** The user with this address, created or updated to exactly these properties. */
export async function upsertUser(
  email: string,
  properties: { emailVerified: boolean; claims: Record<string, unknown> | null },
): Promise<UserRecord> {
  const { auth } = await connect();
  let user: UserRecord;
  try {
    user = await auth.getUserByEmail(email);
    await auth.updateUser(user.uid, { emailVerified: properties.emailVerified, password: PASSWORD });
  } catch (error) {
    if ((error as { code?: unknown }).code !== "auth/user-not-found") {
      throw error;
    }
    user = await auth.createUser({ email, password: PASSWORD, emailVerified: properties.emailVerified });
  }
  await auth.setCustomUserClaims(user.uid, properties.claims);
  return auth.getUser(user.uid);
}

/** The working operator: listed, verified, and carrying `crmAdmin: true`. */
export async function ensureOperator(): Promise<UserRecord> {
  return upsertUser(OPERATOR_EMAIL, { emailVerified: true, claims: { crmAdmin: true } });
}

/** An ID token from the Auth emulator, carrying the user's current claims. */
export async function signIn(email: string): Promise<string> {
  const { authUrl } = await connect();
  const response = await fetch(
    `${authUrl}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=e2e-api-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
    },
  );
  const body = (await response.json()) as { idToken?: string };
  assert.equal(response.status, 200, `sign-in failed: ${JSON.stringify(body)}`);
  assert.ok(body.idToken);
  return body.idToken;
}

export type CallableOutcome = {
  status: number;
  result?: unknown;
  error?: { status: string; message: string; details?: unknown };
};

/** One `crmPortalApi` call over the callable protocol, as the web app's SDK makes it. */
export async function callPortal(data: unknown, idToken?: string): Promise<CallableOutcome> {
  const { functionsUrl } = await connect();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (idToken !== undefined) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const response = await fetch(`${functionsUrl}/crmPortalApi`, {
    method: "POST",
    headers,
    body: JSON.stringify({ data }),
  });
  const body = (await response.json()) as Omit<CallableOutcome, "status">;
  return { status: response.status, ...body };
}

/** The result of a call that must succeed. */
export async function portal<T>(data: unknown, idToken: string): Promise<T> {
  const outcome = await callPortal(data, idToken);
  assert.equal(outcome.status, 200, `crmPortalApi refused: ${JSON.stringify(outcome.error)}`);
  return outcome.result as T;
}

// ---------- MCP over raw HTTP ----------

export const MCP_ENDPOINT = `${EMULATOR_TEST_ORIGIN}/mcp`;

/** A bare `initialize` request to `/mcp`, as a client sends first, with or without a credential. */
export async function postInitialize(authorization: string | undefined): ReturnType<typeof fetch> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (authorization !== undefined) {
    headers.Authorization = authorization;
  }
  return fetch(MCP_ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } },
    }),
  });
}

// ---------- a local stand-in for Firebase Hosting ----------

type Rewrite = { source: string; function?: { functionId: string; region?: string }; destination?: string };

/** `firebase.json`, from `functions/` (how the npm script runs) or the repository root. */
function readFirebaseJson(): { hosting: Array<{ target?: string; rewrites?: Rewrite[] }> } {
  const candidates = [resolve(process.cwd(), "../firebase.json"), resolve(process.cwd(), "firebase.json")];
  const found = candidates.find((candidate) => existsSync(candidate));
  assert.ok(found, `Could not find firebase.json. Looked in: ${candidates.join(", ")}`);
  return JSON.parse(readFileSync(found, "utf8")) as { hosting: Array<{ target?: string; rewrites?: Rewrite[] }> };
}

/** Hosting's glob: `**` crosses segments, `*` stays inside one. */
function globPattern(glob: string): RegExp {
  let pattern = "";
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index];
    if (character === "*" && glob[index + 1] === "*") {
      pattern += ".*";
      index += 1;
    } else if (character === "*") {
      pattern += "[^/]*";
    } else {
      pattern += character.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${pattern}$`);
}

/** Headers that describe one hop, which a proxy does not pass on. */
const HOP_HEADERS = new Set([
  "connection",
  "content-length",
  "content-encoding",
  "host",
  "keep-alive",
  "transfer-encoding",
]);

/**
 * Serves `EMULATOR_TEST_ORIGIN` the way Hosting serves the web app's origin:
 * the `crm` target's rewrites from `firebase.json`, in order, with function
 * rewrites forwarded to the Functions emulator, in the test configuration's
 * region (a fork's rewrites name its own region, which `../hosting.test` checks
 * against `../config`). Anything that falls through to
 * the web app gets a placeholder page, since the suite does not build `web/`.
 * The Hosting emulator itself needs a site target in `.firebaserc`, which a
 * fork configures for its own project.
 */
export async function startHostingStandIn(): Promise<Server> {
  const { functionsUrl } = await connect();
  const site = readFirebaseJson().hosting.find((entry) => entry.target === "crm");
  assert.ok(site?.rewrites, "firebase.json has no rewrites for the crm Hosting target");
  const rewrites = site.rewrites.map((rewrite) => ({ ...rewrite, pattern: globPattern(rewrite.source) }));

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", EMULATOR_TEST_ORIGIN);
      const rewrite = rewrites.find((candidate) => candidate.pattern.test(url.pathname));
      if (rewrite?.function === undefined) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<!doctype html><title>SimplCRM</title>");
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === "string" && !HOP_HEADERS.has(name)) {
          headers[name] = value;
        }
      }
      const upstream = await fetch(`${functionsUrl}/${rewrite.function.functionId}${url.pathname}${url.search}`, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks),
        redirect: "manual",
      });
      const responseHeaders: Record<string, string> = {};
      upstream.headers.forEach((value, name) => {
        if (!HOP_HEADERS.has(name)) {
          responseHeaders[name] = value;
        }
      });
      const body = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, responseHeaders).end(body);
    })().catch((error: unknown) => {
      res.writeHead(502).end(`Hosting stand-in failed: ${String(error)}`);
    });
  });
  const { port, hostname } = new URL(EMULATOR_TEST_ORIGIN);
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(Number(port), hostname, resolveListen);
  });
  return server;
}

export async function stopServer(server: Server | undefined): Promise<void> {
  if (server === undefined) {
    return;
  }
  server.closeAllConnections();
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
}

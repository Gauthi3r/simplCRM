/**
 * Shared fixtures for the MCP and API test files, and nothing else.
 *
 * A recording stand-in for every dependency `dispatchCrmApi` takes, so a test
 * can assert both what a tool returned and which store calls it made, and a
 * connected operator built through the real OAuth flow over the in-memory
 * store. All data is invented.
 */

import { randomBytes } from "node:crypto";
import { URL } from "node:url";

import type { CrmApiDependencies } from "./api";
import type {
  CrmCustomerDetailView,
  CrmCustomerListItem,
  CrmCustomerListView,
  CrmCustomerQuery,
  CrmProjectionStatusView,
  CrmStatusView,
  CrmTodayView,
} from "./api-types";
import { createMemoryMcpOAuthStore, type MemoryMcpOAuthStore } from "./mcp-memory-store";
import {
  createMcpConsentStore,
  exchangeMcpToken,
  mcpEndpoints,
  registerMcpClient,
  s256,
  startMcpAuthorization,
  type McpTokenResponse,
} from "./mcp-oauth";
import type { McpServerInfo } from "./mcp-protocol";

export const FIXTURE_NOW = new Date("2026-09-25T09:00:00.000Z");
export const OPERATOR_UID = "operator-uid";
export const OPERATOR_EMAIL = "ops@example.com";
export const OPERATOR_EMAILS: readonly string[] = [OPERATOR_EMAIL];
/** Deliberately not UTC, so a test that ignores the configured zone shows it. */
export const FIXTURE_TIME_ZONE = "America/New_York";
export const OPERATOR_CLAIMS: Record<string, unknown> = {
  email: OPERATOR_EMAIL,
  email_verified: true,
  crmAdmin: true,
  name: "Avery Operator",
};

export const SERVER_INFO: McpServerInfo = {
  name: "simplcrm",
  title: "SimplCRM",
  version: "0.1.0",
  productDescription: "Customers of an invented note-taking app.",
  timeZone: "UTC",
};

export function customer(overrides: Partial<CrmCustomerListItem> = {}): CrmCustomerListItem {
  return {
    accountId: "acct-1",
    displayName: "Robin Example",
    currentEmail: "robin@example.com",
    emailAliases: ["robin@example.com"],
    commercialState: "trial",
    commercialEndsAt: null,
    productHealth: "active",
    plan: null,
    firstActivityAt: null,
    lastActivityAt: null,
    activityCount: null,
    recentActivityCount: null,
    createdAt: null,
    subscriptionActivatedAt: null,
    source: null,
    trialStartedAt: null,
    followUpDueAt: null,
    followUpCount: 0,
    ...overrides,
  };
}

export type CrmCall = { operation: string; args: unknown };

/**
 * Every dependency, recording its calls. `customers` is what `listCustomers`
 * returns; `fail` replaces every method with a throw of its return value.
 */
export function recordingCrm(
  options: {
    customers?: CrmCustomerListItem[];
    projection?: Partial<CrmProjectionStatusView>;
    fail?: () => unknown;
  } = {},
) {
  const calls: CrmCall[] = [];

  function record<T>(operation: string, args: unknown, value: T): T {
    calls.push({ operation, args });
    if (options.fail !== undefined) {
      throw options.fail();
    }
    return value;
  }

  const query: CrmCustomerQuery = { query: "", commercial: "all", health: "all", sort: "attention" };

  function projectionView(now: Date): CrmProjectionStatusView {
    return {
      asOf: now.toISOString(),
      projectionCount: 12,
      staleProjectionCount: 0,
      latestProjectionAt: now.toISOString(),
      ...options.projection,
    };
  }

  const dependencies: CrmApiDependencies = {
    operatorEmails: OPERATOR_EMAILS,
    timeZone: FIXTURE_TIME_ZONE,
    async today(now) {
      const view: CrmTodayView = { asOf: now.toISOString(), needsYou: [], today: [], recent: [] };
      return record("today", { now }, view);
    },
    async listCustomers(args) {
      const view: CrmCustomerListView = {
        asOf: args.now.toISOString(),
        query: { ...query, ...(args.query as Partial<CrmCustomerQuery>) },
        customers: options.customers ?? [customer()],
      };
      return record("listCustomers", args, view);
    },
    async getCustomer(args) {
      const view: CrmCustomerDetailView = {
        asOf: args.now.toISOString(),
        account: {
          ...customer({ accountId: args.accountId }),
          signedUpAt: null,
          lastOpenedAt: null,
          trialEndsAt: null,
          stripeCustomerId: null,
        },
        notes: [],
        followUps: [],
      };
      return record("getCustomer", args, view);
    },
    async projectionStatus(now) {
      return record("projectionStatus", { now }, projectionView(now));
    },
    async status(now) {
      const projection = projectionView(now);
      const view: CrmStatusView = {
        asOf: now.toISOString(),
        dayKey: now.toISOString().slice(0, 10),
        timeZone: "UTC",
        projection: {
          projectionCount: projection.projectionCount,
          staleProjectionCount: projection.staleProjectionCount,
          latestProjectionAt: projection.latestProjectionAt,
        },
        wakeUp: { enabled: false, schedule: "0 9 * * *", today: null },
        sources: [
          { source: "firebase_auth", status: "connected", covers: "Every user." },
          { source: "activity", status: "not_connected", covers: "Not tracked." },
        ],
      };
      return record("status", { now }, view);
    },
    async createNote(args) {
      return record("createNote", args, { accountId: args.accountId, changedAt: args.now.toISOString(), changed: true });
    },
    async addFollowUp(args) {
      return record("addFollowUp", args, {
        accountId: args.accountId,
        changedAt: args.now.toISOString(),
        changed: true,
        followUpId: "fu-new",
      });
    },
    async completeFollowUp(args) {
      return record("completeFollowUp", args, {
        accountId: args.accountId,
        changedAt: args.now.toISOString(),
        changed: false,
      });
    },
    async describeMcpConnection(args) {
      return record("describeMcpConnection", args, {
        requestId: args.requestId,
        clientName: null,
        returnsTo: "https://claude.ai",
        returnsToKind: "claude",
        expiresAt: args.now.toISOString(),
      });
    },
    async listMcpConnections(args) {
      return record("listMcpConnections", args, { asOf: args.now.toISOString(), connections: [], truncated: false });
    },
    async revokeMcpConnection(args) {
      return record("revokeMcpConnection", args, {
        grantId: args.grantId,
        changed: true,
        changedAt: args.now.toISOString(),
      });
    },
    async approveMcpConnection(args) {
      return record("approveMcpConnection", args, { redirectUrl: "https://claude.ai/api/mcp/auth_callback" });
    },
    async denyMcpConnection(args) {
      return record("denyMcpConnection", args, { redirectUrl: "https://claude.ai/api/mcp/auth_callback" });
    },
    async growthHistory(now) {
      return record("growthHistory", { now }, { asOf: now.toISOString(), days: [], truncated: false });
    },
    async revenueStatus(now) {
      return record("revenueStatus", { now }, { asOf: now.toISOString(), revenue: null });
    },
  };

  return { calls, dependencies };
}

/**
 * A client registered, approved by the operator and holding tokens, through
 * the real flow. For tests about what happens after connecting.
 */
export async function connectedOperator(
  origin: string,
  store: MemoryMcpOAuthStore = createMemoryMcpOAuthStore(),
): Promise<{ store: MemoryMcpOAuthStore; clientId: string; tokens: McpTokenResponse }> {
  const endpoints = mcpEndpoints(origin);
  const redirectUri = "http://localhost:53682/callback";
  const registration = await registerMcpClient({
    body: { redirect_uris: [redirectUri], token_endpoint_auth_method: "none" },
    now: FIXTURE_NOW,
    store,
  });
  const clientId = String(registration.client_id);
  const verifier = randomBytes(32).toString("base64url");

  const outcome = await startMcpAuthorization({
    query: {
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: s256(verifier),
      code_challenge_method: "S256",
    },
    now: FIXTURE_NOW,
    store,
    endpoints,
  });
  if (outcome.kind !== "redirect") {
    throw new Error(outcome.message);
  }
  const requestId = new URL(outcome.location).searchParams.get("request") ?? "";
  const { redirectUrl } = await createMcpConsentStore(store).approveMcpConnection({
    requestId,
    approverUid: OPERATOR_UID,
    now: FIXTURE_NOW,
  });
  const code = new URL(redirectUrl).searchParams.get("code") ?? "";

  const tokens = await exchangeMcpToken({
    body: {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      client_id: clientId,
    },
    authorization: undefined,
    now: FIXTURE_NOW,
    store,
  });
  return { store, clientId, tokens };
}

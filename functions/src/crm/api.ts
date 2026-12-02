/**
 * The one CRM API entry point.
 *
 * Every portal request arrives here as an untyped `data` object from a browser
 * and leaves as one of the responses in `./api-types`. One callable with an
 * `operation` discriminator, rather than an endpoint per operation, is
 * deliberate: the operator gate, the request validation and the error
 * translation are each written once, so no endpoint can quietly forget one.
 * The MCP tools (`./mcp-tools`) call this same dispatcher.
 *
 * **Authorisation runs before the request is parsed.** Not before the store
 * call: before the parse. An unauthorised caller must not be able to discover
 * which operations exist, which account ids are well-formed, or which query
 * fields are accepted, and the only way to be sure is to reject them before
 * looking at `data` at all.
 *
 * **Unknown keys are refused rather than dropped.** A silently ignored field
 * reads to the caller as a filter that was applied.
 *
 * **Errors are translated, never forwarded.** An `HttpsError` was raised on
 * purpose below and carries a code the client can act on, so it passes
 * through. Anything else is a bug or a provider failure, which would
 * otherwise reach the browser with a stack trace or a document path; those
 * become one generic `internal`, and the error's class and code (never its
 * message) go to the server log.
 *
 * The module holds no state, resolves no Firebase symbol and reads no clock:
 * `now` and the stores arrive as arguments.
 */

import { logger } from "firebase-functions/v2";
import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";

import type { CrmSessionView } from "./api-types";
import { assertCrmAdmin } from "./auth";
import type { CrmDailyStatsStore } from "./daily-stats";
import { isMcpGrantId, isMcpRequestId, type CrmMcpConsentStore } from "./mcp-oauth";
import type { CrmMutationStore } from "./mutations";
import type { CrmRevenueStore } from "./revenue";
import type { CrmStatusStore } from "./status";
import type { CrmReadStore } from "./store";
import { failureSummary, hasControlCharacter } from "./text";

/**
 * The request shapes. Field types are `unknown` on purpose: these describe
 * what a browser may send, not what has been checked.
 */
export type CrmApiRequest =
  | { operation: "session" }
  | { operation: "today" }
  | { operation: "listCustomers"; query?: unknown }
  | { operation: "getCustomer"; accountId: unknown }
  | { operation: "settings" }
  | { operation: "status" }
  | { operation: "createNote"; accountId: unknown; body: unknown }
  | { operation: "addFollowUp"; accountId: unknown; title: unknown; reason: unknown; dueAt: unknown }
  | { operation: "completeFollowUp"; accountId: unknown; followUpId: unknown }
  | { operation: "growthHistory" }
  | { operation: "revenueStatus" }
  /**
   * The consent step of the MCP OAuth flow (`./mcp-oauth`). Here rather than
   * on an endpoint of their own so that approving a connection passes the
   * same gate as reading a customer. No MCP tool can reach them.
   */
  | { operation: "describeMcpConnection"; requestId: unknown }
  | { operation: "approveMcpConnection"; requestId: unknown }
  | { operation: "denyMcpConnection"; requestId: unknown }
  /**
   * The connected agents, for Settings, and revoking one. Operator only, and
   * like the consent operations never reachable from an MCP tool: an agent
   * must not be able to list or cut off other connections.
   */
  | { operation: "listMcpConnections" }
  | { operation: "revokeMcpConnection"; grantId: unknown };

/**
 * What the dispatcher needs: the stores, the operator list the gate checks
 * against (`config.operatorEmails`) and the configured time zone the session
 * reports (`config.timeZone`).
 */
export type CrmApiDependencies = CrmReadStore &
  CrmMutationStore &
  CrmMcpConsentStore &
  CrmDailyStatsStore &
  CrmRevenueStore &
  CrmStatusStore & {
    operatorEmails: readonly string[];
    timeZone: string;
  };

type CrmOperation = CrmApiRequest["operation"];

/** Every key each operation may carry, including `operation` itself. */
const OPERATION_KEYS: Record<CrmOperation, readonly string[]> = {
  session: ["operation"],
  today: ["operation"],
  listCustomers: ["operation", "query"],
  getCustomer: ["operation", "accountId"],
  settings: ["operation"],
  status: ["operation"],
  createNote: ["operation", "accountId", "body"],
  addFollowUp: ["operation", "accountId", "title", "reason", "dueAt"],
  completeFollowUp: ["operation", "accountId", "followUpId"],
  growthHistory: ["operation"],
  revenueStatus: ["operation"],
  describeMcpConnection: ["operation", "requestId"],
  approveMcpConnection: ["operation", "requestId"],
  denyMcpConnection: ["operation", "requestId"],
  listMcpConnections: ["operation"],
  revokeMcpConnection: ["operation", "grantId"],
};

/** Keys without which an operation cannot be answered. */
const REQUIRED_KEYS: Record<CrmOperation, readonly string[]> = {
  session: [],
  today: [],
  listCustomers: [],
  getCustomer: ["accountId"],
  settings: [],
  status: [],
  createNote: ["accountId", "body"],
  addFollowUp: ["accountId", "title", "reason", "dueAt"],
  completeFollowUp: ["accountId", "followUpId"],
  growthHistory: [],
  revenueStatus: [],
  describeMcpConnection: ["requestId"],
  approveMcpConnection: ["requestId"],
  denyMcpConnection: ["requestId"],
  listMcpConnections: [],
  revokeMcpConnection: ["grantId"],
};

export const CRM_OPERATIONS = Object.keys(OPERATION_KEYS) as CrmOperation[];

/** Firebase uids are at most 128 characters; Firestore auto ids are 20. */
const MAX_ID_LENGTH = 128;

const UNEXPECTED_FAILURE = "The CRM request could not be completed.";

function invalid(message: string): HttpsError {
  return new HttpsError("invalid-argument", message);
}

function requestRecord(data: unknown): Record<string, unknown> {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw invalid("The request must be an object.");
  }
  return data as Record<string, unknown>;
}

function parseOperation(value: unknown): CrmOperation {
  const operation = CRM_OPERATIONS.find((candidate) => candidate === value);
  if (operation === undefined) {
    // Named rather than hidden: the caller has already passed the gate, and a
    // typo in an operation name should not need a server log to diagnose.
    throw invalid(`operation must be one of: ${CRM_OPERATIONS.join(", ")}`);
  }
  return operation;
}

function assertKeys(record: Record<string, unknown>, operation: CrmOperation): void {
  const allowed = OPERATION_KEYS[operation];
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw invalid(`${operation} does not take a "${key}" field.`);
    }
  }
  for (const key of REQUIRED_KEYS[operation]) {
    if (!(key in record)) {
      throw invalid(`${operation} requires a "${key}" field.`);
    }
  }
}

/**
 * An id safe to put in a Firestore document path. A slash would reach a
 * different collection, and `.` or `..` are segments Firestore rejects
 * outright, which would surface as `internal` rather than the
 * `invalid-argument` a malformed id deserves. Surrounding whitespace from a
 * copy-paste is trimmed.
 */
function parsePathSegment(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw invalid(`${field} must be a string.`);
  }
  const segment = value.trim();
  if (segment === "") {
    throw invalid(`${field} must not be blank.`);
  }
  if (segment.length > MAX_ID_LENGTH) {
    throw invalid(`${field} must be ${MAX_ID_LENGTH} characters or fewer.`);
  }
  if (segment.includes("/")) {
    throw invalid(`${field} must not contain a slash.`);
  }
  if (hasControlCharacter(segment)) {
    throw invalid(`${field} must not contain control characters.`);
  }
  if (segment === "." || segment === "..") {
    throw invalid(`${field} must not be a relative path segment.`);
  }
  return segment;
}

/**
 * A connection request id, exactly as `./mcp-oauth` minted it. Not trimmed:
 * it arrives from the consent URL the server built, never from a copy-paste.
 */
function parseRequestId(value: unknown): string {
  if (typeof value !== "string" || !isMcpRequestId(value)) {
    throw invalid("requestId is not a connection request id.");
  }
  return value;
}

/** A connection's grant id, exactly as `./mcp-oauth` minted it. */
function parseGrantId(value: unknown): string {
  if (typeof value !== "string" || !isMcpGrantId(value)) {
    throw invalid("grantId is not a connection id.");
  }
  return value;
}

function sessionView(
  admin: { uid: string; email: string },
  token: Record<string, unknown>,
  timeZone: string,
): CrmSessionView {
  const name = token.name;
  const displayName = typeof name === "string" && name.trim() !== "" ? name.trim() : null;
  return { signedIn: true, uid: admin.uid, email: admin.email, displayName, timeZone };
}

/**
 * Who is calling: the callable runtime's verified `auth`, or an MCP caller
 * rebuilt from a verified access token and the live Auth record
 * (`./mcp-oauth`). Either way the gate below decides.
 */
export type CrmApiCaller = CallableRequest<unknown>["auth"] | { uid: string; token: Record<string, unknown> };

/** Who is writing: the operator in the web app, or an agent over MCP. Recorded on follow-ups. */
export type CrmApiVia = "portal" | "agent";

export type CrmApiFailureReport = (operation: CrmOperation | null, error: unknown) => void;

/** The error's class and code only: a message or stack can carry a document path. */
function logUnexpectedFailure(operation: CrmOperation | null, error: unknown): void {
  logger.error("crm_api_unexpected_failure", { operation, ...failureSummary(error) });
}

export async function dispatchCrmApi(args: {
  auth: CrmApiCaller;
  data: unknown;
  now: Date;
  dependencies: CrmApiDependencies;
  via?: CrmApiVia;
  reportFailure?: CrmApiFailureReport;
}): Promise<unknown> {
  const { auth, data, now, dependencies } = args;
  const via: CrmApiVia = args.via ?? "portal";
  const reportFailure = args.reportFailure ?? logUnexpectedFailure;
  let operation: CrmOperation | null = null;

  // First, and outside the translation below: the gate already raises the
  // codes it means.
  const caller = auth ?? null;
  const admin = assertCrmAdmin(caller, dependencies.operatorEmails);

  try {
    const record = requestRecord(data);
    operation = parseOperation(record.operation);
    assertKeys(record, operation);

    switch (operation) {
      case "session":
        return sessionView(admin, caller?.token ?? {}, dependencies.timeZone);
      case "today":
        return await dependencies.today(now);
      case "listCustomers":
        // Passed through untouched: `parseCustomerQuery` in the store is the
        // single validator.
        return await dependencies.listCustomers({ query: record.query, now });
      case "getCustomer":
        return await dependencies.getCustomer({ accountId: parsePathSegment(record.accountId, "accountId"), now });
      case "settings":
        return await dependencies.projectionStatus(now);
      case "status":
        return await dependencies.status(now);
      case "createNote":
        return await dependencies.createNote({
          accountId: parsePathSegment(record.accountId, "accountId"),
          body: record.body,
          createdByUid: admin.uid,
          now,
        });
      case "addFollowUp":
        return await dependencies.addFollowUp({
          accountId: parsePathSegment(record.accountId, "accountId"),
          title: record.title,
          reason: record.reason,
          dueAt: record.dueAt,
          createdByUid: admin.uid,
          createdVia: via,
          now,
        });
      case "completeFollowUp":
        return await dependencies.completeFollowUp({
          accountId: parsePathSegment(record.accountId, "accountId"),
          followUpId: parsePathSegment(record.followUpId, "followUpId"),
          now,
        });
      case "growthHistory":
        return await dependencies.growthHistory(now);
      case "revenueStatus":
        return await dependencies.revenueStatus(now);
      case "describeMcpConnection":
        return await dependencies.describeMcpConnection({ requestId: parseRequestId(record.requestId), now });
      case "approveMcpConnection":
        return await dependencies.approveMcpConnection({
          requestId: parseRequestId(record.requestId),
          approverUid: admin.uid,
          now,
        });
      case "denyMcpConnection":
        return await dependencies.denyMcpConnection({ requestId: parseRequestId(record.requestId), now });
      case "listMcpConnections":
        return await dependencies.listMcpConnections({ now });
      case "revokeMcpConnection":
        return await dependencies.revokeMcpConnection({ grantId: parseGrantId(record.grantId), now });
    }
  } catch (error) {
    if (error instanceof HttpsError) {
      throw error;
    }
    reportFailure(operation, error);
    throw new HttpsError("internal", UNEXPECTED_FAILURE);
  }
}

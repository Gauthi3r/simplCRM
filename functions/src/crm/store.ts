/**
 * The bounded Firestore reads behind the portal screens.
 *
 * This module is the seam between Firestore and the pure view builders in
 * `./views`. It reads documents, checks that what came back is the record it
 * claims to be, converts every `Timestamp` to something JSON can carry, and
 * hands the result to a function that has no idea a database exists.
 * Nothing here decides who needs attention or how a list is ordered.
 *
 * **The account bound is a product limit, not unfinished pagination.** Every
 * screen is designed to show the whole customer base at once, so the read
 * asks for one more than the limit and refuses to answer at all if it gets
 * it, rather than returning the first page and letting a customer vanish from
 * a list that looks complete. The refusal names the limit and what to do
 * (`crmLimitError`); `docs/architecture.md` lists the limits.
 *
 * **Malformed projection data fails closed.** `crmAccounts` is written only by
 * the projector, replace-whole, from values already coerced on the way in, so
 * a document that does not typecheck on the way out is a bug, not an
 * untrusted input. Reporting a customer whose commercial state could not be
 * read would be inventing a fact about a real business. One corrupt document
 * takes the screen down until `scripts/rebuild-projections.mjs` is run.
 *
 * **`getFirestore()` is resolved inside each adapter**, so importing this
 * module touches nothing and its arithmetic is tested in plain node.
 */

import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { CRM_ACCOUNTS_COLLECTION } from "./accounts";
import type {
  CrmCustomerDetailView,
  CrmCustomerListView,
  CrmProjectionStatusView,
  CrmTodayView,
} from "./api-types";
import { dayBounds } from "./time";
import type { CrmAccount, CrmCommercialState, CrmPlan, CrmProductHealth } from "./types";
import {
  buildCrmCustomerDetailView,
  buildCrmCustomerListView,
  buildCrmTodayView,
  parseCustomerQuery,
  type CrmFollowUpSource,
  type CrmNoteSource,
} from "./views";

export const CRM_NOTES_COLLECTION = "crmNotes";
export const CRM_FOLLOW_UPS_COLLECTION = "crmFollowUps";

/** The most accounts the portal will serve. An explicit limit, not a page size. */
export const CRM_ACCOUNT_LIMIT = 2000;
/** The most pending follow-ups, across every customer, the lists read at once. */
export const CRM_PENDING_FOLLOW_UP_LIMIT = 2000;
const CRM_NOTE_LIMIT = 500;

/** Which limit a read went past, carried in the error's `details` for the web app. */
export type CrmLimitKind = "accounts" | "follow_ups" | "notes";

/**
 * What the operator, or the agent reading a tool result, is told when a read
 * goes past a limit: which one, the number, why nothing is shown, and what
 * to do. No document path, no id.
 */
const LIMIT_MESSAGES: Record<CrmLimitKind, (limit: number) => string> = {
  accounts: (limit) =>
    `This CRM has more than ${limit} customer records, the most it can show at once. ` +
    "Nothing is shown, because a partial list would hide customers without saying so. " +
    "Single customers can still be opened by id. See Limits in docs/architecture.md.",
  follow_ups: (limit) =>
    `There are more than ${limit} pending follow-ups across all customers, the most the CRM can read at once. ` +
    "Nothing is shown, because a partial list would hide some of them. " +
    "Complete the follow-ups that are done to bring the total under the limit. See Limits in docs/architecture.md.",
  notes: (limit) =>
    `This customer has more than ${limit} notes, the most the CRM can show at once, so the record is not shown.`,
};

export function crmLimitError(kind: CrmLimitKind, limit: number): HttpsError {
  return new HttpsError("failed-precondition", LIMIT_MESSAGES[kind](limit), { limit: kind, max: limit });
}

const DAY_MS = 86_400_000;

/**
 * A document as the adapters hand it over: its id and its untouched body.
 * Raw rather than typed, so the validation below runs on the same values in
 * a test as in production.
 */
export type CrmDocument = { id: string; data: unknown };

export type CrmStoreDependencies = {
  listAccounts(limit: number): Promise<CrmDocument[]>;
  getAccount(accountId: string): Promise<CrmDocument | null>;
  listFollowUps(limit: number): Promise<CrmDocument[]>;
  listFollowUpsForAccount(accountId: string, limit: number): Promise<CrmDocument[]>;
  listNotes(accountId: string, limit: number): Promise<CrmDocument[]>;
};

export type CrmReadStore = {
  today(now: Date): Promise<CrmTodayView>;
  listCustomers(args: { query: unknown; now: Date }): Promise<CrmCustomerListView>;
  getCustomer(args: { accountId: string; now: Date }): Promise<CrmCustomerDetailView>;
  projectionStatus(now: Date): Promise<CrmProjectionStatusView>;
};

// ---------- reading a projection back ----------

/**
 * The one way this module refuses a document. The message names the field
 * and nothing else: no document id, no path, no value.
 */
function malformed(field: string): never {
  throw new HttpsError("internal", `The CRM projection is malformed: ${field}`);
}

function requireRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return malformed(field);
  }
  return value as Record<string, unknown>;
}

function requireString(value: unknown, field: string): string {
  return typeof value === "string" ? value : malformed(field);
}

function nullableString(value: unknown, field: string): string | null {
  return value === null || value === undefined ? null : requireString(value, field);
}

function requireNumber(value: unknown, field: string): number {
  return typeof value === "number" && Number.isFinite(value) ? value : malformed(field);
}

function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : requireNumber(value, field);
}

function requireTimestamp(value: unknown, field: string): Timestamp {
  return value instanceof Timestamp ? value : malformed(field);
}

function nullableTimestamp(value: unknown, field: string): Timestamp | null {
  return value === null || value === undefined ? null : requireTimestamp(value, field);
}

function requireEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  return allowed.find((option) => option === value) ?? malformed(field);
}

function nullableEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T | null {
  return value === null || value === undefined ? null : requireEnum(value, allowed, field);
}

function requireStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) {
    return malformed(field);
  }
  return value.map((entry) => requireString(entry, field));
}

const COMMERCIAL_STATES: readonly CrmCommercialState[] = ["signup", "trial", "paying", "grace_period", "lapsed"];
const PRODUCT_HEALTHS: readonly CrmProductHealth[] = ["never_active", "active", "quiet", "dormant"];
const PLAN_INTERVALS: ReadonlyArray<CrmPlan["interval"]> = ["day", "week", "month", "year"];
const FOLLOW_UP_ORIGINS: readonly CrmFollowUpSource["createdVia"][] = ["portal", "agent"];

function readPlan(value: unknown): CrmPlan | null {
  if (value === null || value === undefined) {
    return null;
  }
  const plan = requireRecord(value, "account.plan");
  return {
    amount: requireNumber(plan.amount, "account.plan.amount"),
    currency: requireString(plan.currency, "account.plan.currency"),
    interval: requireEnum(plan.interval, PLAN_INTERVALS, "account.plan.interval"),
    name: nullableString(plan.name, "account.plan.name"),
  };
}

/**
 * A stored projection as a `CrmAccount`. The document id wins over any
 * stored `accountId`: the key is the fact, and a field that disagrees with
 * it is a stale copy.
 */
export function readCrmAccount(document: CrmDocument): CrmAccount {
  const data = requireRecord(document.data, "account");
  return {
    accountId: document.id,
    currentEmail: nullableString(data.currentEmail, "account.currentEmail"),
    emailAliases: requireStringArray(data.emailAliases, "account.emailAliases"),
    displayName: nullableString(data.displayName, "account.displayName"),
    commercialState: requireEnum(data.commercialState, COMMERCIAL_STATES, "account.commercialState"),
    commercialEndsAt: nullableTimestamp(data.commercialEndsAt, "account.commercialEndsAt"),
    subscriptionActivatedAt: nullableTimestamp(data.subscriptionActivatedAt, "account.subscriptionActivatedAt"),
    trialStartedAt: nullableTimestamp(data.trialStartedAt, "account.trialStartedAt"),
    trialEndsAt: nullableTimestamp(data.trialEndsAt, "account.trialEndsAt"),
    plan: readPlan(data.plan),
    productHealth: nullableEnum(data.productHealth, PRODUCT_HEALTHS, "account.productHealth"),
    firstActivityAt: nullableTimestamp(data.firstActivityAt, "account.firstActivityAt"),
    lastActivityAt: nullableTimestamp(data.lastActivityAt, "account.lastActivityAt"),
    activityCount: nullableNumber(data.activityCount, "account.activityCount"),
    recentActivityCount: nullableNumber(data.recentActivityCount, "account.recentActivityCount"),
    authCreatedAt: nullableTimestamp(data.authCreatedAt, "account.authCreatedAt"),
    lastSignedInAt: nullableTimestamp(data.lastSignedInAt, "account.lastSignedInAt"),
    source: nullableString(data.source, "account.source"),
    stripeCustomerId: nullableString(data.stripeCustomerId, "account.stripeCustomerId"),
    projectedAt: requireTimestamp(data.projectedAt, "account.projectedAt"),
    projectionVersion: requireNumber(data.projectionVersion, "account.projectionVersion"),
  };
}

function readCrmNote(document: CrmDocument): CrmNoteSource {
  const data = requireRecord(document.data, "note");
  return {
    noteId: document.id,
    accountId: requireString(data.accountId, "note.accountId"),
    body: requireString(data.body, "note.body"),
    createdAt: requireTimestamp(data.createdAt, "note.createdAt").toDate(),
  };
}

function readCrmFollowUp(document: CrmDocument): CrmFollowUpSource {
  const data = requireRecord(document.data, "followUp");
  return {
    followUpId: document.id,
    accountId: requireString(data.accountId, "followUp.accountId"),
    title: requireString(data.title, "followUp.title"),
    reason: requireString(data.reason, "followUp.reason"),
    dueAt: requireTimestamp(data.dueAt, "followUp.dueAt").toDate(),
    createdAt: requireTimestamp(data.createdAt, "followUp.createdAt").toDate(),
    updatedAt: requireTimestamp(data.updatedAt, "followUp.updatedAt").toDate(),
    createdVia: requireEnum(data.createdVia, FOLLOW_UP_ORIGINS, "followUp.createdVia"),
  };
}

// ---------- the store ----------

export function createCrmReadStore(
  dependencies: CrmStoreDependencies,
  options: { timeZone: string },
): CrmReadStore {
  function bounded<T>(
    documents: CrmDocument[],
    kind: CrmLimitKind,
    limit: number,
    read: (document: CrmDocument) => T,
  ): T[] {
    // Checked before parsing: a read that is over the limit should cost no work.
    if (documents.length > limit) {
      throw crmLimitError(kind, limit);
    }
    return documents.map(read);
  }

  async function loadAccounts(): Promise<CrmAccount[]> {
    return bounded(
      await dependencies.listAccounts(CRM_ACCOUNT_LIMIT + 1),
      "accounts",
      CRM_ACCOUNT_LIMIT,
      readCrmAccount,
    );
  }

  async function loadFollowUps(): Promise<CrmFollowUpSource[]> {
    return bounded(
      await dependencies.listFollowUps(CRM_PENDING_FOLLOW_UP_LIMIT + 1),
      "follow_ups",
      CRM_PENDING_FOLLOW_UP_LIMIT,
      readCrmFollowUp,
    );
  }

  /**
   * `parseCustomerQuery` throws a plain `Error` written for the person who
   * sent the query; that is exactly what `invalid-argument` should say, rather
   * than a typo in a filter reading as an internal error.
   */
  function parseQuery(input: unknown): ReturnType<typeof parseCustomerQuery> {
    try {
      return parseCustomerQuery(input);
    } catch (error) {
      throw new HttpsError(
        "invalid-argument",
        error instanceof Error ? error.message : "The customer query is invalid.",
      );
    }
  }

  return {
    async today(now) {
      const { todayStart, todayEnd } = dayBounds(now, options.timeZone);
      const [accounts, followUps] = await Promise.all([loadAccounts(), loadFollowUps()]);
      return buildCrmTodayView({ accounts, followUps, now, todayStart, todayEnd });
    },

    async listCustomers({ query, now }) {
      // Parsed first, so a malformed filter costs no reads.
      const parsed = parseQuery(query);
      const [accounts, followUps] = await Promise.all([loadAccounts(), loadFollowUps()]);
      return buildCrmCustomerListView({ accounts, followUps, query: parsed, now });
    },

    async getCustomer({ accountId, now }) {
      const document = await dependencies.getAccount(accountId);
      if (document === null) {
        throw new HttpsError("not-found", "That customer has no CRM record.");
      }
      const account = readCrmAccount(document);
      const [notes, followUps] = await Promise.all([
        dependencies.listNotes(accountId, CRM_NOTE_LIMIT + 1),
        dependencies.listFollowUpsForAccount(accountId, CRM_PENDING_FOLLOW_UP_LIMIT + 1),
      ]);
      return buildCrmCustomerDetailView({
        account,
        // Ordering is `./views`' job, which keeps every per-account read on
        // Firestore's automatic single-field index.
        notes: bounded(notes, "notes", CRM_NOTE_LIMIT, readCrmNote),
        followUps: bounded(followUps, "follow_ups", CRM_PENDING_FOLLOW_UP_LIMIT, readCrmFollowUp),
        now,
      });
    },

    async projectionStatus(now) {
      const accounts = await loadAccounts();
      // Strictly older, so a record refreshed exactly a day ago is not yet
      // stale: a daily rhythm lands on that boundary.
      const staleBeforeMs = now.getTime() - DAY_MS;
      let staleProjectionCount = 0;
      let latestMs: number | null = null;
      for (const account of accounts) {
        const projectedMs = account.projectedAt.toMillis();
        if (projectedMs < staleBeforeMs) {
          staleProjectionCount += 1;
        }
        if (latestMs === null || projectedMs > latestMs) {
          latestMs = projectedMs;
        }
      }
      return {
        asOf: now.toISOString(),
        projectionCount: accounts.length,
        staleProjectionCount,
        // Null when there is nothing to report, never the request time.
        latestProjectionAt: latestMs === null ? null : new Date(latestMs).toISOString(),
      };
    },
  };
}

// ---------- production adapters ----------

function db(): Firestore {
  return getFirestore();
}

async function listCollection(collection: string, limit: number): Promise<CrmDocument[]> {
  const snapshot = await db().collection(collection).limit(limit).get();
  return snapshot.docs.map((document) => ({ id: document.id, data: document.data() }));
}

/** Equality only, so this uses Firestore's automatic single-field index. */
async function listForAccount(collection: string, accountId: string, limit: number): Promise<CrmDocument[]> {
  const snapshot = await db().collection(collection).where("accountId", "==", accountId).limit(limit).get();
  return snapshot.docs.map((document) => ({ id: document.id, data: document.data() }));
}

export function createProductionCrmReadStore(options: { timeZone: string }): CrmReadStore {
  return createCrmReadStore(
    {
      listAccounts: (limit) => listCollection(CRM_ACCOUNTS_COLLECTION, limit),
      async getAccount(accountId) {
        const snapshot = await db().collection(CRM_ACCOUNTS_COLLECTION).doc(accountId).get();
        return snapshot.exists ? { id: snapshot.id, data: snapshot.data() } : null;
      },
      listFollowUps: (limit) => listCollection(CRM_FOLLOW_UPS_COLLECTION, limit),
      listFollowUpsForAccount: (accountId, limit) => listForAccount(CRM_FOLLOW_UPS_COLLECTION, accountId, limit),
      listNotes: (accountId, limit) => listForAccount(CRM_NOTES_COLLECTION, accountId, limit),
    },
    options,
  );
}

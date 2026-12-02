/**
 * The CRM's one history of totals: `crmDailyStats/{date}`.
 *
 * The projection holds today's state and dated facts per account, never a
 * past total, so "how many paying customers a month ago" has no honest answer
 * from it. After each daily rebuild, `crmDailyRefresh` writes one document
 * per local date (`config.timeZone`) counting what the fresh projection
 * says, and Growth draws that series. The series starts the day SimplCRM is
 * deployed; nothing before then can be reconstructed and nothing here
 * pretends to.
 *
 * Counts only. No account id, name or address is written, so there is
 * nothing to erase with an account: an erased account simply stops being
 * counted from the next day.
 *
 * Writing is idempotent per day: the document is replaced whole, so a retried
 * run on the same date leaves one document holding the last count. The pure
 * part (`buildCrmDailyStats`, `readDailyStatsDay`) takes no Firestore and no
 * clock.
 */

import { FieldPath, getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";

import { CRM_ACCOUNTS_COLLECTION } from "./accounts";
import type { CrmCommercialState } from "./types";

export const CRM_DAILY_STATS_COLLECTION = "crmDailyStats";
/** The most days `growthHistory` returns, the newest ones: a little over two years. */
export const GROWTH_HISTORY_LIMIT = 800;

const COMMERCIAL_STATES: readonly CrmCommercialState[] = ["signup", "trial", "paying", "grace_period", "lapsed"];
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** One day's counts. */
export type CrmDailyStatsCounts = {
  /** Every account in the projection. */
  accounts: number;
  byCommercialState: Record<CrmCommercialState, number>;
  /** Accounts whose subscription is active (`paying`). Grace period is counted apart. */
  payingAccounts: number;
  trialAccounts: number;
  /**
   * Accounts whose product health is `active`. Null when no activity source
   * is configured: not tracked, which is not the same as nobody active.
   */
  activeAccounts: number | null;
};

export type CrmDailyStatsDay = CrmDailyStatsCounts & {
  /** The local date, `YYYY-MM-DD`. */
  date: string;
  recordedAt: string;
  /**
   * Monthly recurring revenue that morning in minor units (`./revenue`), or
   * null when it was not computed (Stripe off, or could not be read).
   */
  mrrAmount: number | null;
  /** The currency of `mrrAmount`, or null with it. */
  currency: string | null;
};

export type CrmGrowthHistoryView = {
  asOf: string;
  /** Oldest first. Empty until the first daily run after deploy. */
  days: CrmDailyStatsDay[];
  /** True when there were more than `GROWTH_HISTORY_LIMIT` days and the oldest were left out. */
  truncated: boolean;
};

export type CrmDailyStatsStore = {
  growthHistory(now: Date): Promise<CrmGrowthHistoryView>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function emptyStates(): Record<CrmCommercialState, number> {
  return Object.fromEntries(COMMERCIAL_STATES.map((state) => [state, 0])) as Record<CrmCommercialState, number>;
}

/**
 * Count a projection, one stored `crmAccounts` document per entry. An unknown
 * commercial state is not guessed into a bucket: it counts towards
 * `accounts` only. `activityTracked` is whether any activity source is
 * configured. Pure.
 */
export function buildCrmDailyStats(
  accounts: readonly Record<string, unknown>[],
  activityTracked: boolean,
): CrmDailyStatsCounts {
  const byCommercialState = emptyStates();
  let active = 0;
  for (const account of accounts) {
    const state = COMMERCIAL_STATES.find((candidate) => candidate === account.commercialState);
    if (state !== undefined) {
      byCommercialState[state] += 1;
    }
    if (account.productHealth === "active") {
      active += 1;
    }
  }
  return {
    accounts: accounts.length,
    byCommercialState,
    payingAccounts: byCommercialState.paying,
    trialAccounts: byCommercialState.trial,
    activeAccounts: activityTracked ? active : null,
  };
}

/** A stored active count: a number this code wrote, or null for "not tracked". */
function activeCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

/** A stored day as the wire carries it, or null when it is not one this code wrote. Pure. */
export function readDailyStatsDay(id: string, data: Record<string, unknown>): CrmDailyStatsDay | null {
  if (!DATE_KEY.test(id) || !(data.recordedAt instanceof Timestamp) || !isRecord(data.byCommercialState)) {
    return null;
  }
  const states = data.byCommercialState;
  const mrrAmount =
    typeof data.mrrAmount === "number" && Number.isFinite(data.mrrAmount) && data.mrrAmount >= 0
      ? Math.round(data.mrrAmount)
      : null;
  return {
    date: id,
    recordedAt: data.recordedAt.toDate().toISOString(),
    accounts: count(data.accounts),
    byCommercialState: Object.fromEntries(COMMERCIAL_STATES.map((state) => [state, count(states[state])])) as Record<
      CrmCommercialState,
      number
    >,
    payingAccounts: count(data.payingAccounts),
    trialAccounts: count(data.trialAccounts),
    activeAccounts: activeCount(data.activeAccounts),
    mrrAmount,
    currency: mrrAmount !== null && typeof data.currency === "string" ? data.currency : null,
  };
}

export type CrmDailyStatsPorts = {
  /** The newest `limit` stored days, newest first. */
  listNewestDays(limit: number): Promise<Array<{ id: string; data: Record<string, unknown> }>>;
};

export function createDailyStatsStore(ports: CrmDailyStatsPorts): CrmDailyStatsStore {
  return {
    async growthHistory(now) {
      const newest = await ports.listNewestDays(GROWTH_HISTORY_LIMIT + 1);
      const days = newest
        .slice(0, GROWTH_HISTORY_LIMIT)
        .map(({ id, data }) => readDailyStatsDay(id, data))
        .filter((day): day is CrmDailyStatsDay => day !== null)
        .reverse();
      return { asOf: now.toISOString(), days, truncated: newest.length > GROWTH_HISTORY_LIMIT };
    },
  };
}

/** The last `limit` of an oldest-first list, newest first. */
export function newestFirst<T>(oldestFirst: readonly T[], limit: number): T[] {
  return oldestFirst.slice(Math.max(0, oldestFirst.length - limit)).reverse();
}

// ---------- production adapters ----------

function db(): Firestore {
  return getFirestore();
}

export function createProductionDailyStatsStore(): CrmDailyStatsStore {
  return createDailyStatsStore({
    async listNewestDays(limit) {
      // Document ids are the dates, so id order is date order. Read oldest
      // first and keep the tail: ordering by document id descending would
      // need a composite index, and the emulator does not enforce indexes,
      // so that version passes every test and fails in production. One small
      // document per day keeps reading them all cheap.
      const snapshot = await db().collection(CRM_DAILY_STATS_COLLECTION).orderBy(FieldPath.documentId()).get();
      return newestFirst(snapshot.docs, limit).map((document) => ({ id: document.id, data: document.data() }));
    },
  });
}

/**
 * Count the projection as it stands and replace `crmDailyStats/{date}`.
 * Reads only the fields it counts. `revenue` is what the same run computed,
 * or null when it was not: the day is then recorded without it.
 */
export async function recordCrmDailyStats(args: {
  date: string;
  now: Date;
  activityTracked: boolean;
  revenue: { mrrAmount: number; currency: string } | null;
}): Promise<CrmDailyStatsCounts> {
  const { date, now, revenue } = args;
  if (!DATE_KEY.test(date)) {
    throw new Error("recordCrmDailyStats: date must be YYYY-MM-DD.");
  }
  const snapshot = await db()
    .collection(CRM_ACCOUNTS_COLLECTION)
    .select("commercialState", "productHealth")
    .get();
  const counts = buildCrmDailyStats(
    snapshot.docs.map((document) => document.data()),
    args.activityTracked,
  );
  await db()
    .collection(CRM_DAILY_STATS_COLLECTION)
    .doc(date)
    .set({
      ...counts,
      date,
      recordedAt: Timestamp.fromDate(now),
      mrrAmount: revenue?.mrrAmount ?? null,
      currency: revenue?.currency ?? null,
    });
  return counts;
}

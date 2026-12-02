/**
 * Pure derivation of the portal views.
 *
 * Nothing in this file reads or writes Firestore, calls the Admin SDK, reads a
 * clock, logs, or touches the network. Every instant arrives as an argument,
 * including `now`, which is what makes the boundaries testable: whether a
 * trial ending in exactly three days is on Today decides what the operator
 * sees, and a function that read its own clock could only be tested
 * approximately.
 *
 * `CrmAccount` is imported as a type, so the Firestore `Timestamp` values on
 * it are read (`toMillis`, `toDate`) but never constructed, and this module
 * loads in a plain node test with no Admin app.
 *
 * Three conventions run through the file. Dates leave as ISO strings and
 * comparisons happen in milliseconds. Every ordering is total: each
 * comparator ends in an id, and text is compared through `toLowerCase()`
 * rather than `localeCompare`, whose result depends on the runtime's ICU
 * data. And arrays that leave here are fresh copies, so a later mutation of a
 * response cannot reach into the caller's projection objects.
 */

import type {
  CrmAttentionItem,
  CrmAttentionKind,
  CrmCustomerDetailView,
  CrmCustomerListItem,
  CrmCustomerListView,
  CrmCustomerQuery,
  CrmFollowUpView,
  CrmNoteView,
  CrmTodayView,
} from "./api-types";
import type { CrmAccount } from "./types";

/**
 * The Firestore `Timestamp` type, reached through the projection rather than
 * imported, so `firebase-admin` never appears in this module.
 */
type SourceTimestamp = NonNullable<CrmAccount["commercialEndsAt"]>;

const DAY_MS = 86_400_000;

/** Recent means the last seven days; a trial is ending within three. */
const RECENT_WINDOW_MS = 7 * DAY_MS;
const TRIAL_ENDING_WINDOW_MS = 3 * DAY_MS;

const MAX_QUERY_LENGTH = 200;

// ---------- shared helpers ----------

export function instantMs(value: Date, field: string): number {
  const millis = value.getTime();
  if (!Number.isFinite(millis)) {
    throw new Error(`${field} must be a valid date`);
  }
  return millis;
}

export function isoOrNull(value: SourceTimestamp | null): string | null {
  return value === null ? null : value.toDate().toISOString();
}

export function millisOrNull(value: SourceTimestamp | null): number | null {
  return value === null ? null : value.toMillis();
}

function blankToNull(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Case-insensitive and locale-independent, so the order is the same everywhere. */
export function compareText(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Ascending, with "no time for this" sorted last rather than first. */
export function compareAscending(a: number | null, b: number | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return a - b;
}

/** Descending, again with unknown last: newest first, undated at the bottom. */
function compareDescending(a: number | null, b: number | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return b - a;
}

export function accountLabelOf(account: CrmAccount): string {
  return blankToNull(account.displayName) ?? blankToNull(account.currentEmail) ?? account.accountId;
}

// ---------- source shapes supplied by the store layer ----------

/**
 * A follow-up and a note as the store layer hands them over, with `Date`
 * rather than `Timestamp`, so fixtures are written the same way production
 * data arrives.
 */
export type CrmFollowUpSource = {
  followUpId: string;
  accountId: string;
  title: string;
  reason: string;
  dueAt: Date;
  createdAt: Date;
  updatedAt: Date;
  createdVia: "portal" | "agent";
};

export type CrmNoteSource = {
  noteId: string;
  accountId: string;
  body: string;
  createdAt: Date;
};

/** Soonest due first, then the id, so two follow-ups for the same moment stay put. */
export function compareFollowUps(a: CrmFollowUpSource, b: CrmFollowUpSource): number {
  const byDue = a.dueAt.getTime() - b.dueAt.getTime();
  return byDue !== 0 ? byDue : compareText(a.followUpId, b.followUpId);
}

export function followUpsByAccount(
  followUps: readonly CrmFollowUpSource[],
): Map<string, CrmFollowUpSource[]> {
  const byAccount = new Map<string, CrmFollowUpSource[]>();
  for (const followUp of followUps) {
    const list = byAccount.get(followUp.accountId) ?? [];
    list.push(followUp);
    byAccount.set(followUp.accountId, list);
  }
  for (const list of byAccount.values()) {
    list.sort(compareFollowUps);
  }
  return byAccount;
}

// ---------- the customer query validator ----------

const CUSTOMER_QUERY_KEYS = ["query", "commercial", "health", "sort"] as const;

const COMMERCIAL_FILTERS: ReadonlyArray<CrmCustomerQuery["commercial"]> = ["all", "trial", "paying", "lapsed"];
export const HEALTH_FILTERS: ReadonlyArray<CrmCustomerQuery["health"]> = [
  "all",
  "active",
  "quiet",
  "dormant",
  "never_active",
];
const CUSTOMER_SORTS: ReadonlyArray<CrmCustomerQuery["sort"]> = ["attention", "newest", "activity", "name"];

function queryRecord(input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) {
    return {};
  }
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Customer query must be an object");
  }
  return { ...(input as Record<string, unknown>) };
}

function parseQueryText(value: unknown): string {
  if (value === undefined) {
    return "";
  }
  if (typeof value !== "string") {
    throw new Error("query must be a string");
  }
  // Measured after trimming, so trailing whitespace cannot push an otherwise
  // valid search over the limit.
  const trimmed = value.trim();
  if (trimmed.length > MAX_QUERY_LENGTH) {
    throw new Error(`query must be ${MAX_QUERY_LENGTH} characters or fewer`);
  }
  return trimmed;
}

function parseFilter<T extends string>(value: unknown, allowed: ReadonlyArray<T>, field: string, fallback: T): T {
  if (value === undefined) {
    return fallback;
  }
  const match = allowed.find((option) => option === value);
  if (match === undefined) {
    throw new Error(`${field} must be one of: ${allowed.join(", ")}`);
  }
  return match;
}

/**
 * The one place an untrusted list query becomes a `CrmCustomerQuery`.
 *
 * Unknown keys are rejected rather than dropped. A silently ignored `limit`
 * or `page` reads to the caller as a filter that was applied, and the
 * response would look like a complete answer to a question nobody asked.
 */
export function parseCustomerQuery(input: unknown): CrmCustomerQuery {
  const record = queryRecord(input);
  for (const key of Object.keys(record)) {
    if (!CUSTOMER_QUERY_KEYS.some((known) => known === key)) {
      throw new Error(`Unknown customer query field: ${key}`);
    }
  }
  return {
    query: parseQueryText(record.query),
    commercial: parseFilter(record.commercial, COMMERCIAL_FILTERS, "commercial", "all"),
    health: parseFilter(record.health, HEALTH_FILTERS, "health", "all"),
    sort: parseFilter(record.sort, CUSTOMER_SORTS, "sort", "attention"),
  };
}

// ---------- attention predicates, shared by Today and the attention sort ----------

export function isDormantPaying(account: CrmAccount): boolean {
  return account.commercialState === "paying" && account.productHealth === "dormant";
}

export function trialEndingMs(account: CrmAccount, nowMs: number): number | null {
  if (account.commercialState !== "trial") {
    return null;
  }
  const endsMs = millisOrNull(account.commercialEndsAt);
  // Strictly after now: a trial whose end has arrived is not ending, it has
  // ended, and the commercial state will say so on the next refresh.
  if (endsMs === null || endsMs <= nowMs || endsMs > nowMs + TRIAL_ENDING_WINDOW_MS) {
    return null;
  }
  return endsMs;
}

/**
 * Inclusive at both ends, and a future timestamp does not qualify: Auth and
 * Stripe times come from other clocks, and "not older than seven days" with
 * no upper bound would keep a time from the future recent forever.
 */
function withinRecentWindow(millis: number | null, nowMs: number): number | null {
  if (millis === null || millis > nowMs || millis < nowMs - RECENT_WINDOW_MS) {
    return null;
  }
  return millis;
}

function recentActivationMs(account: CrmAccount, nowMs: number): number | null {
  // A lapsed customer keeps their activation date, but it is history rather
  // than news, so only a current payer can be a recent activation.
  if (account.commercialState !== "paying") {
    return null;
  }
  return withinRecentWindow(millisOrNull(account.subscriptionActivatedAt), nowMs);
}

function recentSignupMs(account: CrmAccount, nowMs: number): number | null {
  return withinRecentWindow(millisOrNull(account.authCreatedAt), nowMs);
}

// ---------- Today ----------

const PRIORITY_RANK: Record<CrmAttentionItem["priority"], number> = {
  urgent: 0,
  high: 1,
  normal: 2,
};

/**
 * Why each calculated kind is on the list. A follow-up shows its own title
 * instead. None of these promise a deadline: the item shows its own date.
 */
const CALCULATED_REASONS: Record<Exclude<CrmAttentionKind, "follow_up">, string> = {
  new_signup: "Signed up recently",
  new_subscription: "Started paying recently",
  trial_ending: "Trial is ending",
  grace_period: "Payment failed and Stripe is retrying",
  dormant_paying: "Paying, but no recent activity",
};

/** An item plus the instant it sorts on, so the comparator never re-parses an ISO string. */
type Ranked = { item: CrmAttentionItem; sortMs: number | null };

function toInstant(value: SourceTimestamp | Date | null): { iso: string; millis: number } | null {
  if (value === null) {
    return null;
  }
  const date = value instanceof Date ? value : value.toDate();
  return { iso: date.toISOString(), millis: date.getTime() };
}

function attentionItem(args: {
  account: CrmAccount;
  kind: CrmAttentionKind;
  priority: CrmAttentionItem["priority"];
  reason: string;
  occurredAt: SourceTimestamp | Date | null;
  dueAt: SourceTimestamp | Date | null;
  followUpId?: string;
}): Ranked {
  const { account, kind, priority, reason, followUpId } = args;
  const occurred = toInstant(args.occurredAt);
  const due = toInstant(args.dueAt);
  return {
    item: {
      // A follow-up id is appended because an account can carry several, and
      // two cards with one id would collapse into one on the screen.
      itemId: followUpId === undefined ? `${kind}:${account.accountId}` : `${kind}:${account.accountId}:${followUpId}`,
      accountId: account.accountId,
      accountLabel: accountLabelOf(account),
      accountEmail: blankToNull(account.currentEmail),
      kind,
      priority,
      reason,
      occurredAt: occurred?.iso ?? null,
      dueAt: due?.iso ?? null,
      commercialState: account.commercialState,
      productHealth: account.productHealth,
      // Only a follow-up was created by a person, so it is the only thing to
      // finish. The rest recalculate themselves out of existence.
      canComplete: kind === "follow_up",
      followUpId: followUpId ?? null,
    },
    // The date the operator is being asked about: the due date when one is
    // promised, otherwise when the thing happened.
    sortMs: due?.millis ?? occurred?.millis ?? null,
  };
}

function compareAttention(a: Ranked, b: Ranked): number {
  return (
    PRIORITY_RANK[a.item.priority] - PRIORITY_RANK[b.item.priority] ||
    compareAscending(a.sortMs, b.sortMs) ||
    compareText(a.item.accountLabel, b.item.accountLabel) ||
    compareText(a.item.itemId, b.item.itemId)
  );
}

function ordered(ranked: Ranked[]): CrmAttentionItem[] {
  return [...ranked].sort(compareAttention).map((entry) => entry.item);
}

/**
 * The operator's morning list, calculated on request.
 *
 * `todayStart` and `todayEnd` are arguments because "today" is a local-day
 * question that belongs at the API edge with the configured timezone. They
 * are checked against `now`, because a day that does not contain the
 * current instant is a caller bug that would otherwise produce a plausible,
 * wrong list. `todayEnd` decides how far ahead a follow-up still counts as
 * due today; overdue is measured against `now`, which is what the customer
 * list uses too, so the two screens never disagree about the same promise.
 */
export function buildCrmTodayView(args: {
  accounts: readonly CrmAccount[];
  followUps: readonly CrmFollowUpSource[];
  now: Date;
  todayStart: Date;
  todayEnd: Date;
}): CrmTodayView {
  const { accounts, followUps, now } = args;
  const nowMs = instantMs(now, "now");
  const todayStartMs = instantMs(args.todayStart, "todayStart");
  const todayEndMs = instantMs(args.todayEnd, "todayEnd");
  if (todayStartMs > nowMs) {
    throw new Error("todayStart must not be after now");
  }
  if (nowMs > todayEndMs) {
    throw new Error("todayEnd must not be before now");
  }

  const pending = followUpsByAccount(followUps);
  const needsYou: Ranked[] = [];
  const dueToday: Ranked[] = [];
  const recent: Ranked[] = [];

  for (const account of accounts) {
    // A follow-up whose account has no projection is skipped: the card links
    // to a customer, and there is no customer to open.
    for (const followUp of pending.get(account.accountId) ?? []) {
      const dueMs = followUp.dueAt.getTime();
      const overdue = dueMs < nowMs;
      const item = attentionItem({
        account,
        kind: "follow_up",
        priority: overdue ? "urgent" : "high",
        reason: followUp.title,
        occurredAt: followUp.createdAt,
        dueAt: followUp.dueAt,
        followUpId: followUp.followUpId,
      });
      if (overdue) {
        needsYou.push(item);
      } else if (dueMs <= todayEndMs) {
        dueToday.push(item);
      }
    }

    if (account.commercialState === "grace_period") {
      needsYou.push(
        attentionItem({
          account,
          kind: "grace_period",
          priority: "urgent",
          reason: CALCULATED_REASONS.grace_period,
          occurredAt: null,
          dueAt: account.commercialEndsAt,
        }),
      );
    }

    if (isDormantPaying(account)) {
      needsYou.push(
        attentionItem({
          account,
          kind: "dormant_paying",
          priority: "high",
          reason: CALCULATED_REASONS.dormant_paying,
          // When the customer last did anything, which is what makes the case.
          occurredAt: account.lastActivityAt,
          dueAt: null,
        }),
      );
    }

    if (trialEndingMs(account, nowMs) !== null) {
      dueToday.push(
        attentionItem({
          account,
          kind: "trial_ending",
          priority: "high",
          reason: CALCULATED_REASONS.trial_ending,
          occurredAt: null,
          dueAt: account.commercialEndsAt,
        }),
      );
    }

    if (recentSignupMs(account, nowMs) !== null) {
      recent.push(
        attentionItem({
          account,
          kind: "new_signup",
          priority: "normal",
          reason: CALCULATED_REASONS.new_signup,
          occurredAt: account.authCreatedAt,
          dueAt: null,
        }),
      );
    }

    if (recentActivationMs(account, nowMs) !== null) {
      recent.push(
        attentionItem({
          account,
          kind: "new_subscription",
          priority: "normal",
          reason: CALCULATED_REASONS.new_subscription,
          occurredAt: account.subscriptionActivatedAt,
          dueAt: null,
        }),
      );
    }
  }

  return {
    asOf: now.toISOString(),
    needsYou: ordered(needsYou),
    today: ordered(dueToday),
    recent: ordered(recent),
  };
}

// ---------- the customer row, shared by the list and the detail header ----------

function toCustomerItem(account: CrmAccount, followUps: readonly CrmFollowUpSource[]): CrmCustomerListItem {
  const earliest = followUps.length === 0 ? null : [...followUps].sort(compareFollowUps)[0];
  return {
    accountId: account.accountId,
    displayName: account.displayName,
    currentEmail: account.currentEmail,
    emailAliases: [...account.emailAliases],
    commercialState: account.commercialState,
    commercialEndsAt: isoOrNull(account.commercialEndsAt),
    productHealth: account.productHealth,
    plan: account.plan === null ? null : { ...account.plan },
    firstActivityAt: isoOrNull(account.firstActivityAt),
    lastActivityAt: isoOrNull(account.lastActivityAt),
    activityCount: account.activityCount,
    recentActivityCount: account.recentActivityCount,
    // Never `projectedAt`: a rebuild would turn every long-standing account
    // into this morning's sign-up.
    createdAt: isoOrNull(account.authCreatedAt),
    subscriptionActivatedAt: isoOrNull(account.subscriptionActivatedAt),
    source: account.source,
    trialStartedAt: isoOrNull(account.trialStartedAt),
    followUpDueAt: earliest === null ? null : earliest.dueAt.toISOString(),
    followUpCount: followUps.length,
  };
}

// ---------- customer list ----------

/**
 * How far up the list an account sits under the attention sort: the Today
 * buckets flattened onto one account, in the same order, so the two screens
 * agree about who matters most.
 */
function attentionRankOf(account: CrmAccount, followUps: readonly CrmFollowUpSource[], nowMs: number): number {
  if (followUps.some((followUp) => followUp.dueAt.getTime() < nowMs)) {
    return 0;
  }
  if (account.commercialState === "grace_period") {
    return 1;
  }
  if (isDormantPaying(account)) {
    return 2;
  }
  if (trialEndingMs(account, nowMs) !== null) {
    return 3;
  }
  if (recentActivationMs(account, nowMs) !== null) {
    return 4;
  }
  if (recentSignupMs(account, nowMs) !== null) {
    return 5;
  }
  return 6;
}

function matchesCommercial(account: CrmAccount, filter: CrmCustomerQuery["commercial"]): boolean {
  switch (filter) {
    case "all":
      return true;
    case "trial":
      return account.commercialState === "trial";
    case "paying":
      return account.commercialState === "paying";
    case "lapsed":
      return account.commercialState === "grace_period" || account.commercialState === "lapsed";
  }
}

function matchesHealth(account: CrmAccount, filter: CrmCustomerQuery["health"]): boolean {
  return filter === "all" || account.productHealth === filter;
}

function matchesSearch(item: CrmCustomerListItem, term: string): boolean {
  if (term === "") {
    return true;
  }
  return [item.displayName, item.currentEmail, ...item.emailAliases, item.accountId].some(
    (candidate) => candidate !== null && candidate.toLowerCase().includes(term),
  );
}

type ListRow = {
  item: CrmCustomerListItem;
  label: string;
  rank: number;
  createdMs: number | null;
  lastActivityMs: number | null;
};

function compareRows(sort: CrmCustomerQuery["sort"]): (a: ListRow, b: ListRow) => number {
  return (a, b) => {
    const primary =
      sort === "attention"
        ? a.rank - b.rank
        : sort === "newest"
          ? compareDescending(a.createdMs, b.createdMs)
          : sort === "activity"
            ? compareDescending(a.lastActivityMs, b.lastActivityMs)
            : 0;
    // Every sort ends the same way, so an equal rank is never left to the
    // order Firestore happened to return.
    return primary || compareText(a.label, b.label) || compareText(a.item.accountId, b.item.accountId);
  };
}

export function buildCrmCustomerListView(args: {
  accounts: readonly CrmAccount[];
  followUps: readonly CrmFollowUpSource[];
  query: CrmCustomerQuery;
  now: Date;
}): CrmCustomerListView {
  const { accounts, followUps, query, now } = args;
  const nowMs = instantMs(now, "now");
  const pending = followUpsByAccount(followUps);
  const term = query.query.trim().toLowerCase();

  const rows: ListRow[] = [];
  for (const account of accounts) {
    if (!matchesCommercial(account, query.commercial) || !matchesHealth(account, query.health)) {
      continue;
    }
    const accountFollowUps = pending.get(account.accountId) ?? [];
    const item = toCustomerItem(account, accountFollowUps);
    if (!matchesSearch(item, term)) {
      continue;
    }
    rows.push({
      item,
      label: accountLabelOf(account),
      rank: attentionRankOf(account, accountFollowUps, nowMs),
      createdMs: millisOrNull(account.authCreatedAt),
      lastActivityMs: millisOrNull(account.lastActivityAt),
    });
  }
  rows.sort(compareRows(query.sort));

  return {
    asOf: now.toISOString(),
    // Echoed so the client sees the query actually applied: search text
    // arrives trimmed.
    query: { query: query.query, commercial: query.commercial, health: query.health, sort: query.sort },
    customers: rows.map((row) => row.item),
  };
}

// ---------- customer detail ----------

function toNoteView(note: CrmNoteSource): CrmNoteView {
  return { noteId: note.noteId, accountId: note.accountId, body: note.body, createdAt: note.createdAt.toISOString() };
}

function toFollowUpView(followUp: CrmFollowUpSource): CrmFollowUpView {
  return {
    followUpId: followUp.followUpId,
    accountId: followUp.accountId,
    title: followUp.title,
    reason: followUp.reason,
    dueAt: followUp.dueAt.toISOString(),
    createdAt: followUp.createdAt.toISOString(),
    updatedAt: followUp.updatedAt.toISOString(),
    createdVia: followUp.createdVia,
  };
}

export function buildCrmCustomerDetailView(args: {
  account: CrmAccount;
  notes: readonly CrmNoteSource[];
  followUps: readonly CrmFollowUpSource[];
  now: Date;
}): CrmCustomerDetailView {
  const { account, now } = args;
  instantMs(now, "now");

  // Nothing belonging to another account may appear in this record. The
  // store queries by account, so a mismatch means a bug there or a
  // hand-assembled argument; neither is a reason to show one customer's note
  // inside another customer's record, where the operator would act on it.
  const notes = args.notes.filter((note) => note.accountId === account.accountId);
  const followUps = args.followUps.filter((followUp) => followUp.accountId === account.accountId);

  return {
    asOf: now.toISOString(),
    account: {
      ...toCustomerItem(account, followUps),
      signedUpAt: isoOrNull(account.authCreatedAt),
      lastOpenedAt: isoOrNull(account.lastSignedInAt),
      trialEndsAt: isoOrNull(account.trialEndsAt),
      stripeCustomerId: account.stripeCustomerId,
    },
    notes: [...notes]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || compareText(a.noteId, b.noteId))
      .map(toNoteView),
    followUps: [...followUps].sort(compareFollowUps).map(toFollowUpView),
  };
}

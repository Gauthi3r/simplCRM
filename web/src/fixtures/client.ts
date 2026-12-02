/**
 * The fixture implementation of `PortalClient`: the demo, fully offline.
 *
 * It behaves like a slow, fallible network client on purpose (fixed delay,
 * typed rejections, cloned payloads) so the screens exercise their real
 * pending, error and invalidation paths rather than rendering synchronously
 * against a local object. Nothing here touches the network or the clock.
 *
 * It also derives what the server derives, using the same rules as
 * `functions/src/crm/views.ts`: the three attention groups, the attention
 * rank, the search and filter semantics, and the row's follow-up date. That
 * duplication is the point. A fixture that returned canned groups would let
 * the UI be built against an ordering the backend never produces, and setting
 * a follow-up here has to move the account between groups exactly as it will
 * in production. The validation limits are copied for the same reason: a
 * sheet that accepts 200 characters locally and fails at 160 in production is
 * a bug this file exists to catch first.
 */

import {
  FIXTURE_APP_VERSION,
  FIXTURE_BUILT_AT,
  monthlyAmount,
  OPERATOR_EMAIL,
  OPERATOR_NAME,
  type FixtureAccount,
  type FixtureConnection,
} from "@/fixtures/data";
import { clone, createFixtureStore, type FixtureStore } from "@/fixtures/store";
import {
  PortalNotFoundError,
  PortalOfflineError,
  PortalRequestError,
} from "@/lib/errors";
import type {
  AddFollowUpInput,
  AttentionItem,
  AttentionKind,
  ConnectionDecision,
  ConnectionRequest,
  ConnectionsView,
  CreateNoteInput,
  CustomerDetailView,
  CustomerListItem,
  CustomerListView,
  CustomerQuery,
  FixtureControls,
  FixtureScenario,
  FollowUpMutationResult,
  FollowUpView,
  GrowthHistoryView,
  MutationResult,
  NoteView,
  PortalClient,
  PortalSession,
  Priority,
  RevenueStatusView,
  RevokeConnectionResult,
  SettingsView,
  SourceStatus,
  StatusView,
  TodayView,
} from "@/lib/types";
import { browserTimeZone, dateKeyIn, dayBoundsIn } from "@/lib/zoned-time";

export { FIXTURE_NOW } from "@/fixtures/data";

const REQUEST_DELAY_MS = 120;

const DAY_MS = 86_400_000;
const RECENT_WINDOW_MS = 7 * DAY_MS;
const TRIAL_ENDING_WINDOW_MS = 3 * DAY_MS;
const FOLLOW_UP_HORIZON_MS = 365 * DAY_MS;

const NOTE_MAX = 4000;
const NOTE_LIMIT = 500;
const FOLLOW_UP_TITLE_MAX = 160;
const FOLLOW_UP_REASON_MAX = 1000;
const SEARCH_MAX = 200;

/** The demo reads every source, described as the server describes a connected one. */
const FIXTURE_SOURCES: SourceStatus[] = [
  {
    source: "firebase_auth",
    status: "connected",
    covers: "Every user: email address, display name, sign-up time and last sign-in.",
  },
  {
    source: "user_profiles",
    status: "connected",
    covers: 'Profile documents in "users": display name and source when set.',
  },
  {
    source: "activity",
    status: "connected",
    covers:
      'New documents in "invoices": first and last activity, counts (all time and 30 days) and product health.',
  },
  {
    source: "stripe",
    status: "connected",
    covers:
      "Subscriptions, read-only: trial, paying, failed payment (grace period) and lapsed, the plan, and monthly recurring revenue. Checkout sessions and abandoned checkouts are not tracked.",
  },
];

/** The demo's morning wake-up, as the functions config default sets it. */
const WAKE_UP_SCHEDULE = "0 9 * * *";

const PRIORITY_RANK: Record<Priority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
};

/**
 * Why each calculated kind is on the list, word for word as the server phrases
 * it. None of them promise a deadline: the card shows its own date, and copy
 * saying something is due "now" would be a claim about the request time.
 */
const CALCULATED_REASONS: Record<Exclude<AttentionKind, "follow_up">, string> = {
  new_signup: "Signed up recently",
  new_subscription: "Started paying recently",
  trial_ending: "Trial is ending",
  grace_period: "Payment failed and the grace period is running",
  dormant_paying: "Paying, but no recent activity",
};

function delay(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, REQUEST_DELAY_MS);
  });
}

/** Case-insensitive and locale-independent, as the server's comparator is. */
function compareText(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** Ascending, with "we have no time for this" sorted last rather than first. */
function compareAscending(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** Descending, again with unknown last: newest first, undated at the bottom. */
function compareDescending(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function millisOrNull(iso: string | null): number | null {
  if (iso === null) return null;
  const millis = Date.parse(iso);
  return Number.isNaN(millis) ? null : millis;
}

function blankToNull(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** The server's label rule: falls back to the account id, not to nice copy. */
function accountLabelOf(account: FixtureAccount): string {
  return (
    blankToNull(account.displayName) ??
    blankToNull(account.currentEmail) ??
    account.accountId
  );
}

function isDormantPaying(account: FixtureAccount): boolean {
  return account.commercialState === "paying" && account.productHealth === "dormant";
}

/**
 * Strictly after now: a trial whose end has already arrived is not ending, it
 * has ended, and the commercial state will say so on the next projection.
 */
function trialEndingMs(account: FixtureAccount, nowMs: number): number | null {
  if (account.commercialState !== "trial") return null;
  const endsMs = millisOrNull(account.commercialEndsAt);
  if (endsMs === null || endsMs <= nowMs || endsMs > nowMs + TRIAL_ENDING_WINDOW_MS) {
    return null;
  }
  return endsMs;
}

/** Inclusive at both ends, and a future timestamp does not qualify. */
function withinRecentWindow(millis: number | null, nowMs: number): number | null {
  if (millis === null) return null;
  if (millis > nowMs || millis < nowMs - RECENT_WINDOW_MS) return null;
  return millis;
}

function recentActivationMs(account: FixtureAccount, nowMs: number): number | null {
  // A lapsed customer keeps their activation date, but it is history rather
  // than news, so only a current payer can be a recent activation.
  if (account.commercialState !== "paying") return null;
  return withinRecentWindow(millisOrNull(account.subscriptionActivatedAt), nowMs);
}

function recentSignupMs(account: FixtureAccount, nowMs: number): number | null {
  return withinRecentWindow(millisOrNull(account.createdAt), nowMs);
}

type RankedItem = { item: AttentionItem; sortMs: number | null };

function compareFollowUps(a: FollowUpView, b: FollowUpView): number {
  const byDue = Date.parse(a.dueAt) - Date.parse(b.dueAt);
  return byDue !== 0 ? byDue : compareText(a.followUpId, b.followUpId);
}

function attentionItem(args: {
  account: FixtureAccount;
  kind: AttentionKind;
  priority: Priority;
  reason: string;
  occurredAt: string | null;
  dueAt: string | null;
  followUpId?: string;
}): RankedItem {
  const { account, kind, priority, reason, occurredAt, dueAt, followUpId } = args;

  return {
    item: {
      itemId:
        followUpId === undefined
          ? `${kind}:${account.accountId}`
          : `${kind}:${account.accountId}:${followUpId}`,
      accountId: account.accountId,
      accountLabel: accountLabelOf(account),
      accountEmail: blankToNull(account.currentEmail),
      kind,
      priority,
      reason,
      occurredAt,
      dueAt,
      commercialState: account.commercialState,
      productHealth: account.productHealth,
      // Only a follow-up was created by a person, so it is the only thing there
      // is to finish. The rest recalculate themselves out of existence.
      canComplete: kind === "follow_up",
      followUpId: followUpId ?? null,
    },
    // The date the operator is being asked about: the promise when there is
    // one, otherwise when the thing happened.
    sortMs: millisOrNull(dueAt) ?? millisOrNull(occurredAt),
  };
}

function orderedItems(ranked: RankedItem[]): AttentionItem[] {
  return ranked
    .toSorted((a, b) => {
      const byPriority = PRIORITY_RANK[a.item.priority] - PRIORITY_RANK[b.item.priority];
      if (byPriority !== 0) return byPriority;

      const byTime = compareAscending(a.sortMs, b.sortMs);
      if (byTime !== 0) return byTime;

      const byLabel = compareText(a.item.accountLabel, b.item.accountLabel);
      if (byLabel !== 0) return byLabel;

      return compareText(a.item.itemId, b.item.itemId);
    })
    .map((entry) => entry.item);
}

function toRow(account: FixtureAccount, followUps: readonly FollowUpView[]): CustomerListItem {
  const earliest = followUps.length === 0 ? null : followUps.toSorted(compareFollowUps)[0];
  return {
    accountId: account.accountId,
    displayName: account.displayName,
    currentEmail: account.currentEmail,
    emailAliases: [...account.emailAliases],
    commercialState: account.commercialState,
    commercialEndsAt: account.commercialEndsAt,
    plan: account.plan === null ? null : { ...account.plan },
    productHealth: account.productHealth,
    firstActivityAt: account.firstActivityAt,
    lastActivityAt: account.lastActivityAt,
    activityCount: account.activityCount,
    recentActivityCount: account.recentActivityCount,
    createdAt: account.createdAt,
    subscriptionActivatedAt: account.subscriptionActivatedAt,
    source: account.source,
    trialStartedAt: account.trialStartedAt,
    followUpDueAt: earliest?.dueAt ?? null,
    followUpCount: followUps.length,
  };
}

/**
 * How far up the list an account sits under the attention sort: the attention
 * groups flattened onto one account, in the same order, so Home and Customers
 * agree about who matters most.
 */
function attentionRankOf(args: {
  account: FixtureAccount;
  followUps: readonly FollowUpView[];
  nowMs: number;
}): number {
  const { account, followUps, nowMs } = args;

  if (followUps.some((followUp) => Date.parse(followUp.dueAt) < nowMs)) return 0;
  if (account.commercialState === "grace_period") return 1;
  if (isDormantPaying(account)) return 2;
  if (trialEndingMs(account, nowMs) !== null) return 3;
  if (recentActivationMs(account, nowMs) !== null) return 4;
  if (recentSignupMs(account, nowMs) !== null) return 5;
  return 6;
}

function matchesCommercial(account: FixtureAccount, filter: CustomerQuery["commercial"]): boolean {
  switch (filter) {
    case "all":
      return true;
    case "trial":
      return account.commercialState === "trial";
    case "paying":
      return account.commercialState === "paying";
    case "lapsed":
      // One control for both, because an operator chasing lapsed payers wants
      // the ones still inside the grace window most of all.
      return account.commercialState === "grace_period" || account.commercialState === "lapsed";
  }
}

function matchesHealth(account: FixtureAccount, filter: CustomerQuery["health"]): boolean {
  if (filter === "all") return true;
  return account.productHealth === filter;
}

function matchesSearch(row: CustomerListItem, term: string): boolean {
  if (term === "") return true;

  const haystack = [row.displayName, row.currentEmail, ...row.emailAliases];

  return haystack.some(
    (candidate) => candidate !== null && candidate.toLowerCase().includes(term),
  );
}

function parseText(value: unknown, field: string, maximum: number): string {
  if (typeof value !== "string") {
    throw new PortalRequestError(`${field} must be text.`);
  }

  const trimmed = value.trim();
  const length = Array.from(trimmed).length;

  if (length === 0) {
    throw new PortalRequestError(`The ${field} cannot be empty.`);
  }
  if (length > maximum) {
    throw new PortalRequestError(
      `The ${field} must be ${maximum.toLocaleString("en-GB")} characters or fewer.`,
    );
  }
  return trimmed;
}

/**
 * Canonical ISO only, and inside the year the server accepts.
 *
 * `toISOString() !== value` is the server's own check, so a `"2026-08-25"` date
 * or a second-precision instant is refused here too rather than being silently
 * widened and then rejected in production.
 */
function parseCanonicalInstant(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new PortalRequestError(`The ${field} must be a canonical ISO instant.`);
  }
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime()) || instant.toISOString() !== value) {
    throw new PortalRequestError(`The ${field} must be a canonical ISO instant.`);
  }
  return value;
}

function parseDueAt(value: unknown, nowIso: string): string {
  const dueAt = parseCanonicalInstant(value, "due date");
  const dueAtMs = Date.parse(dueAt);
  const nowMs = Date.parse(nowIso);
  if (dueAtMs < nowMs || dueAtMs > nowMs + FOLLOW_UP_HORIZON_MS) {
    throw new PortalRequestError("The due date must be between now and 365 days from now.");
  }
  return dueAt;
}

export function createFixturePortalClient(
  store: FixtureStore = createFixtureStore(),
  options: { timeZone?: string; signedIn?: boolean } = {},
): PortalClient & FixtureControls & { store: FixtureStore } {
  // The demo has no server config, so its days are the viewer's own.
  const timeZone = options.timeZone ?? browserTimeZone();
  if (options.signedIn) {
    store.update((draft) => {
      draft.signedIn = true;
    });
  }

  function assertOnline(): void {
    if (store.getSnapshot().scenario === "offline") {
      throw new PortalOfflineError();
    }
  }

  function assertMutable(): void {
    const { scenario } = store.getSnapshot();

    if (scenario === "offline") {
      throw new PortalOfflineError();
    }
    if (scenario === "error") {
      throw new PortalRequestError(
        "The CRM could not reach the upstream service. Nothing was changed, so you can try again.",
      );
    }
  }

  /**
   * A request that can still be answered: pending and not yet expired, the
   * same two conditions the server checks. Anything else reads as not found,
   * which is what the server says for both.
   */
  function answerableConnection(requestId: string): FixtureConnection {
    const { connections, now } = store.getSnapshot();
    const connection = connections.find(
      (entry) =>
        entry.requestId === requestId &&
        entry.status === "pending" &&
        Date.parse(entry.expiresAt) > Date.parse(now),
    );

    if (!connection) {
      throw new PortalNotFoundError(
        "This connection request has expired or was already answered. Start again from your agent.",
      );
    }
    return connection;
  }

  function decideConnection(requestId: string, status: "approved" | "denied"): ConnectionDecision {
    const connection = answerableConnection(requestId);
    store.update((draft) => {
      for (const entry of draft.connections) {
        if (entry.requestId === requestId) {
          entry.status = status;
        }
      }
      // An approval becomes a connected agent, as the server's token
      // exchange would make it a grant a moment later.
      if (status === "approved") {
        draft.nextId += 1;
        draft.agents.unshift({
          grantId: `demoAgent${draft.nextId}`.padEnd(43, "0"),
          clientName: connection.clientName,
          connectedAt: draft.now,
          lastRefreshedAt: null,
          expiresAt: new Date(Date.parse(draft.now) + 30 * 86_400_000).toISOString(),
        });
      }
    });

    const url = new URL(connection.redirectUri);
    if (status === "approved") {
      url.searchParams.set("code", "demo-code");
    } else {
      url.searchParams.set("error", "access_denied");
    }
    url.searchParams.set("state", connection.state);
    return { redirectUrl: url.href };
  }

  function isEmptyScenario(): boolean {
    return store.getSnapshot().scenario === "empty";
  }

  function requireAccount(accountId: string): FixtureAccount {
    const account = store.getSnapshot().accounts.find((entry) => entry.accountId === accountId);

    if (!account) {
      throw new PortalNotFoundError("That customer has no CRM record.");
    }
    return account;
  }

  function followUpsFor(accountId: string): FollowUpView[] {
    return store
      .getSnapshot()
      .followUps.filter((entry) => entry.accountId === accountId)
      .toSorted(compareFollowUps);
  }

  function notesFor(accountId: string): NoteView[] {
    return store
      .getSnapshot()
      .notes.filter((note) => note.accountId === accountId)
      .toSorted((a, b) => {
        const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        return byTime !== 0 ? byTime : compareText(a.noteId, b.noteId);
      });
  }

  function buildToday(): TodayView {
    const { now, accounts } = store.getSnapshot();
    const nowMs = Date.parse(now);
    const todayEndMs = Date.parse(dayBoundsIn(now, timeZone).end);

    const needsYou: RankedItem[] = [];
    const dueToday: RankedItem[] = [];
    const recent: RankedItem[] = [];

    for (const account of accounts) {
      for (const followUp of followUpsFor(account.accountId)) {
        const dueMs = Date.parse(followUp.dueAt);
        // Overdue is measured against `now`, not the start of the day, so the
        // customer list and this list never disagree about the same promise.
        const isOverdue = dueMs < nowMs;
        const item = attentionItem({
          account,
          kind: "follow_up",
          priority: isOverdue ? "urgent" : "high",
          reason: followUp.title,
          occurredAt: followUp.createdAt,
          dueAt: followUp.dueAt,
          followUpId: followUp.followUpId,
        });

        if (isOverdue) {
          needsYou.push(item);
        } else if (dueMs <= todayEndMs) {
          dueToday.push(item);
        }
        // Anything later is a promise for another day.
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
            // When the customer last did anything, which is the fact that
            // makes the case. Null when they never have.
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
            occurredAt: account.createdAt,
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
      asOf: now,
      needsYou: orderedItems(needsYou),
      today: orderedItems(dueToday),
      recent: orderedItems(recent),
    };
  }

  const signedOut: PortalSession = {
    signedIn: false,
    uid: null,
    email: null,
    displayName: null,
    timeZone: null,
  };

  const client: PortalClient & FixtureControls & { store: FixtureStore } = {
    store,

    async getSession(): Promise<PortalSession> {
      await delay();
      assertOnline();
      const { signedIn } = store.getSnapshot();

      return signedIn
        ? {
            signedIn: true,
            uid: "demo-operator",
            email: OPERATOR_EMAIL,
            displayName: OPERATOR_NAME,
            timeZone,
          }
        : { ...signedOut };
    },

    async signIn(): Promise<PortalSession> {
      await delay();
      assertMutable();
      store.update((draft) => {
        draft.signedIn = true;
      });
      return client.getSession();
    },

    async signOut(): Promise<void> {
      await delay();
      store.update((draft) => {
        draft.signedIn = false;
      });
    },

    async getToday(): Promise<TodayView> {
      await delay();
      assertOnline();

      if (isEmptyScenario()) {
        return { asOf: store.getSnapshot().now, needsYou: [], today: [], recent: [] };
      }

      return clone(buildToday());
    },

    async listCustomers(query: CustomerQuery): Promise<CustomerListView> {
      await delay();
      assertOnline();

      if (query.query.trim().length > SEARCH_MAX) {
        throw new PortalRequestError(`The search must be ${SEARCH_MAX} characters or fewer.`);
      }

      const { now, accounts } = store.getSnapshot();
      // Echoed as the server echoes it: the canonical query, search trimmed.
      const echoed: CustomerQuery = { ...clone(query), query: query.query.trim() };

      if (isEmptyScenario()) {
        return { asOf: now, query: echoed, customers: [] };
      }

      const nowMs = Date.parse(now);
      const term = query.query.trim().toLowerCase();

      const rows: { row: CustomerListItem; label: string; rank: number }[] = [];

      for (const account of accounts) {
        if (!matchesCommercial(account, query.commercial) || !matchesHealth(account, query.health)) {
          continue;
        }

        const followUps = followUpsFor(account.accountId);
        const row = toRow(account, followUps);
        if (!matchesSearch(row, term)) {
          continue;
        }

        rows.push({
          row,
          label: accountLabelOf(account),
          rank: attentionRankOf({ account, followUps, nowMs }),
        });
      }

      const ordered = rows.toSorted((a, b) => {
        switch (query.sort) {
          case "attention": {
            const byRank = a.rank - b.rank;
            if (byRank !== 0) return byRank;
            break;
          }
          case "newest": {
            const byCreated = compareDescending(
              millisOrNull(a.row.createdAt),
              millisOrNull(b.row.createdAt),
            );
            if (byCreated !== 0) return byCreated;
            break;
          }
          case "activity": {
            const byActivity = compareDescending(
              millisOrNull(a.row.lastActivityAt),
              millisOrNull(b.row.lastActivityAt),
            );
            if (byActivity !== 0) return byActivity;
            break;
          }
          case "name":
            break;
        }

        // Every sort ends the same way, so an equal rank never depends on the
        // order the store happened to hold.
        const byLabel = compareText(a.label, b.label);
        return byLabel !== 0 ? byLabel : compareText(a.row.accountId, b.row.accountId);
      });

      return clone({
        asOf: now,
        query: echoed,
        customers: ordered.map((entry) => entry.row),
      });
    },

    async getCustomer(accountId: string): Promise<CustomerDetailView> {
      await delay();
      assertOnline();

      const account = requireAccount(accountId);
      const followUps = followUpsFor(accountId);
      const { now } = store.getSnapshot();

      return clone({
        asOf: now,
        account: {
          ...toRow(account, followUps),
          signedUpAt: account.signedUpAt,
          lastOpenedAt: account.lastOpenedAt,
          trialEndsAt: account.trialEndsAt,
          stripeCustomerId: account.stripeCustomerId,
        },
        notes: notesFor(accountId),
        followUps,
      });
    },

    async createNote(input: CreateNoteInput): Promise<MutationResult> {
      await delay();
      assertMutable();

      // Validation before the account lookup, as the server does it, so a
      // blank note on a missing account still reads as a blank note.
      const body = parseText(input.body, "note", NOTE_MAX);
      requireAccount(input.accountId);

      if (notesFor(input.accountId).length >= NOTE_LIMIT) {
        throw new PortalRequestError("This customer already has the maximum number of notes.");
      }

      const now = store.getSnapshot().now;

      store.update((draft) => {
        draft.nextId += 1;
        draft.notes.push({
          noteId: `note-${String(draft.nextId).padStart(3, "0")}`,
          accountId: input.accountId,
          body,
          createdAt: now,
        });
      });

      return { accountId: input.accountId, changedAt: now, changed: true };
    },

    async addFollowUp(input: AddFollowUpInput): Promise<FollowUpMutationResult> {
      await delay();
      assertMutable();

      const now = store.getSnapshot().now;
      const title = parseText(input.title, "title", FOLLOW_UP_TITLE_MAX);
      const reason = parseText(input.reason, "reason", FOLLOW_UP_REASON_MAX);
      const dueAt = parseDueAt(input.dueAt, now);
      requireAccount(input.accountId);

      let followUpId = "";
      store.update((draft) => {
        draft.nextId += 1;
        followUpId = `fu-${String(draft.nextId).padStart(3, "0")}`;
        draft.followUps.push({
          followUpId,
          accountId: input.accountId,
          title,
          reason,
          dueAt,
          createdAt: now,
          updatedAt: now,
          createdVia: "portal",
        });
      });

      return { accountId: input.accountId, changedAt: now, changed: true, followUpId };
    },

    async completeFollowUp(accountId: string, followUpId: string): Promise<MutationResult> {
      await delay();
      assertMutable();

      requireAccount(accountId);
      const now = store.getSnapshot().now;
      const existed = followUpsFor(accountId).some((entry) => entry.followUpId === followUpId);

      if (existed) {
        store.update((draft) => {
          draft.followUps = draft.followUps.filter((entry) => entry.followUpId !== followUpId);
        });
      }

      // `changed: false` is a success: the follow-up is gone either way, so a
      // second press is not an error to report.
      return { accountId, changedAt: now, changed: existed };
    },

    async getSettings(): Promise<SettingsView> {
      await delay();
      assertOnline();

      const { now, projection } = store.getSnapshot();

      return clone({
        asOf: now,
        appVersion: FIXTURE_APP_VERSION,
        builtAt: FIXTURE_BUILT_AT,
        ...projection,
      });
    },

    async getConnectionRequest(requestId: string): Promise<ConnectionRequest> {
      await delay();
      assertOnline();

      const connection = answerableConnection(requestId);
      return clone({
        requestId: connection.requestId,
        clientName: connection.clientName,
        returnsTo: connection.returnsTo,
        returnsToKind: connection.returnsToKind,
        expiresAt: connection.expiresAt,
      });
    },

    async approveConnection(requestId: string): Promise<ConnectionDecision> {
      await delay();
      assertMutable();
      return decideConnection(requestId, "approved");
    },

    async denyConnection(requestId: string): Promise<ConnectionDecision> {
      await delay();
      assertMutable();
      return decideConnection(requestId, "denied");
    },

    async listConnections(): Promise<ConnectionsView> {
      await delay();
      assertOnline();

      const { now, agents } = store.getSnapshot();
      return clone({ asOf: now, connections: isEmptyScenario() ? [] : agents, truncated: false });
    },

    async revokeConnection(grantId: string): Promise<RevokeConnectionResult> {
      await delay();
      assertMutable();

      const { now, agents } = store.getSnapshot();
      if (!agents.some((agent) => agent.grantId === grantId)) {
        throw new PortalNotFoundError("That agent connection no longer exists.");
      }
      store.update((draft) => {
        draft.agents = draft.agents.filter((agent) => agent.grantId !== grantId);
      });
      return { grantId, changed: true, changedAt: now };
    },

    /** Today's wake-up as seeded, and the projection status. Every source is connected. */
    async getStatus(): Promise<StatusView> {
      await delay();
      assertOnline();

      const { now, wakeUp, projection } = store.getSnapshot();
      return clone({
        asOf: now,
        dayKey: dateKeyIn(now, timeZone),
        timeZone,
        wakeUp: {
          enabled: true,
          schedule: WAKE_UP_SCHEDULE,
          today: isEmptyScenario() ? null : wakeUp,
        },
        projection: {
          projectionCount: isEmptyScenario() ? 0 : projection.projectionCount,
          staleProjectionCount: isEmptyScenario() ? 0 : projection.staleProjectionCount,
          latestProjectionAt: isEmptyScenario() ? null : projection.latestProjectionAt,
        },
        sources: FIXTURE_SOURCES,
      });
    },

    async getGrowthHistory(): Promise<GrowthHistoryView> {
      await delay();
      assertOnline();

      const { now, dailyStats } = store.getSnapshot();
      return clone({ asOf: now, days: isEmptyScenario() ? [] : dailyStats, truncated: false });
    },

    /**
     * Worked out from the demo accounts as the server works it out from
     * Stripe: each paying or grace-period customer's plan, per month, so
     * Home's figure agrees with the paying customers beside it.
     */
    async getRevenueStatus(): Promise<RevenueStatusView> {
      await delay();
      assertOnline();

      const { now, accounts, projection } = store.getSnapshot();
      if (isEmptyScenario()) {
        return { asOf: now, revenue: null };
      }
      const live = accounts.filter(
        (account) =>
          (account.commercialState === "paying" || account.commercialState === "grace_period") &&
          account.plan !== null,
      );
      return clone({
        asOf: now,
        revenue: {
          mrrAmount: live.reduce((sum, account) => sum + (account.plan ? monthlyAmount(account.plan) : 0), 0),
          currency: "usd",
          subscriptions: live.length,
          pastDueSubscriptions: live.filter((account) => account.commercialState === "grace_period").length,
          otherCurrencies: [],
          unreadableDiscounts: 0,
          unpricedItems: 0,
          computedAt: projection.latestProjectionAt ?? now,
          source: "daily",
        },
      });
    },

    async resetFixtures(): Promise<void> {
      // Reset restores the data, not the session. Signing the viewer out
      // mid-demo would contradict "reset and return to Home".
      const wasSignedIn = store.getSnapshot().signedIn;
      store.reset();
      store.update((draft) => {
        draft.signedIn = wasSignedIn;
      });
      await delay();
    },

    async setFixtureScenario(scenario: FixtureScenario): Promise<void> {
      store.update((draft) => {
        draft.scenario = scenario;
      });
      await delay();
    },
  };

  return client;
}

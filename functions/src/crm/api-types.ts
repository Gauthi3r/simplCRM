/**
 * The portal wire contract: every type that crosses `crmPortalApi`.
 *
 * The web app keeps a mirror of this file (`web/src/lib/types.ts`); change
 * both together. Two rules hold throughout. Timestamps are ISO strings, not
 * Firestore `Timestamp` values: the browser receives JSON and the server
 * owns every date comparison, which is why `asOf` is part of each response
 * rather than something the client reads from its own clock. And nothing is
 * optional. A field that could be absent would make "we do not know" and "we
 * did not send it" the same thing on the client, so unknown values are
 * explicitly `null`.
 *
 * `createdAt` and `signedUpAt` are the sharp edge of that. Both come from the
 * Firebase Auth creation time and stay null when it is missing. Falling back
 * to `projectedAt` would be easy and wrong: after a rebuild every
 * long-standing account would look like it signed up this morning.
 */

import type { CrmCommercialState, CrmPlan, CrmProductHealth } from "./types";

export type { CrmCommercialState, CrmPlan, CrmProductHealth } from "./types";
export type { CrmDailyStatsDay, CrmGrowthHistoryView } from "./daily-stats";
export type { CrmRevenueStatusView, CrmRevenueView } from "./revenue";

/**
 * Who the caller is, according to the verified token, and the time zone the
 * CRM keeps its days in. Nothing is read from the request.
 *
 * `timeZone` rides on the session because the web app reads the session
 * before any screen renders, and every "today", due date and calendar week
 * it shows has to fall on the same day boundaries the server uses.
 */
export type CrmSessionView = {
  signedIn: true;
  uid: string;
  email: string;
  displayName: string | null;
  /** IANA, from `timeZone` in the configuration. */
  timeZone: string;
};

/**
 * Why an account is on the operator's list.
 *
 * `follow_up` is the only kind a person created, which is also why it is the
 * only completable one. The rest are recalculated from current state on every
 * request and disappear when the state or the time window moves, so there is
 * nothing to complete, snooze or dismiss.
 *
 * - `grace_period`: a payment failed and Stripe is retrying.
 * - `dormant_paying`: paying, but no activity for longer than the quiet window.
 * - `trial_ending`: a trial ends within three days.
 * - `new_signup`, `new_subscription`: in the last seven days.
 */
export type CrmAttentionKind =
  | "follow_up"
  | "new_signup"
  | "new_subscription"
  | "trial_ending"
  | "grace_period"
  | "dormant_paying";

export type CrmAttentionItem = {
  itemId: string;
  accountId: string;
  accountLabel: string;
  /**
   * The address to write to, or null when the account has none. Separate
   * from `accountLabel`, which is a display name when there is one: a
   * copy-to-clipboard control needs the address without a round trip.
   */
  accountEmail: string | null;
  kind: CrmAttentionKind;
  priority: "urgent" | "high" | "normal";
  reason: string;
  occurredAt: string | null;
  dueAt: string | null;
  commercialState: CrmCommercialState;
  productHealth: CrmProductHealth | null;
  canComplete: boolean;
  /** Which follow-up this is, since an account can carry several. Null otherwise. */
  followUpId: string | null;
};

export type CrmTodayView = {
  asOf: string;
  /** Overdue follow-ups, failed payments and paying customers gone quiet. */
  needsYou: CrmAttentionItem[];
  /** Follow-ups due today and trials ending soon. */
  today: CrmAttentionItem[];
  /** Sign-ups and first payments in the last seven days. */
  recent: CrmAttentionItem[];
};

/** One of an account's pending follow-ups. Completing one deletes it. */
export type CrmFollowUpView = {
  followUpId: string;
  accountId: string;
  title: string;
  reason: string;
  dueAt: string;
  createdAt: string;
  updatedAt: string;
  /** `agent` when written over MCP, `portal` when written in the web app. */
  createdVia: "portal" | "agent";
};

export type CrmNoteView = {
  noteId: string;
  accountId: string;
  body: string;
  createdAt: string;
};

/**
 * The canonical, validated list query. `lapsed` covers both `grace_period`
 * and `lapsed`, because an operator chasing lapsed payers wants the ones
 * still inside the grace window most of all.
 */
export type CrmCustomerQuery = {
  query: string;
  commercial: "all" | "trial" | "paying" | "lapsed";
  health: "all" | "active" | "quiet" | "dormant" | "never_active";
  sort: "attention" | "newest" | "activity" | "name";
};

export type CrmCustomerListItem = {
  accountId: string;
  displayName: string | null;
  currentEmail: string | null;
  emailAliases: string[];
  commercialState: CrmCommercialState;
  commercialEndsAt: string | null;
  /** Null when no activity source is configured. */
  productHealth: CrmProductHealth | null;
  plan: CrmPlan | null;
  firstActivityAt: string | null;
  lastActivityAt: string | null;
  /** Null when no activity source is configured. */
  activityCount: number | null;
  /** In the last 30 days. Null when no activity source is configured. */
  recentActivityCount: number | null;
  createdAt: string | null;
  subscriptionActivatedAt: string | null;
  /** Where the user came from, from the configured profile field. */
  source: string | null;
  trialStartedAt: string | null;
  /** The earliest pending follow-up, and how many there are. */
  followUpDueAt: string | null;
  followUpCount: number;
};

export type CrmCustomerListView = {
  asOf: string;
  query: CrmCustomerQuery;
  customers: CrmCustomerListItem[];
};

export type CrmCustomerDetailView = {
  asOf: string;
  account: CrmCustomerListItem & {
    signedUpAt: string | null;
    lastOpenedAt: string | null;
    trialEndsAt: string | null;
    stripeCustomerId: string | null;
  };
  /** Newest first. */
  notes: CrmNoteView[];
  /** Pending only, soonest first. */
  followUps: CrmFollowUpView[];
};

export type CrmProjectionStatusView = {
  asOf: string;
  projectionCount: number;
  staleProjectionCount: number;
  latestProjectionAt: string | null;
};

/** One data source and whether this deployment reads it. */
export type CrmSourceStatus = {
  source: "firebase_auth" | "user_profiles" | "activity" | "stripe";
  status: "connected" | "not_connected";
  covers: string;
};

/**
 * What happened to today's wake-up, as recorded in `crmWakeUps/{date}`.
 *
 * - `sent`: the webhook answered 2xx.
 * - `failed`: it answered something else (`status`), or the call never left
 *   the server on either attempt (`code`).
 * - `unknown`: the call timed out or broke after it may have arrived.
 * - `empty`: nobody needed attention, so nothing was sent.
 * - `not_configured`: the URL secret is empty or not https.
 * - `list_failed`: the attention list could not be built; nothing was sent.
 * - `sending`: a run's claim on the day, before its call has an answer.
 * - `other`: a stored value this build does not know.
 */
export type CrmWakeUpOutcome =
  | "sent"
  | "failed"
  | "unknown"
  | "empty"
  | "not_configured"
  | "list_failed"
  | "sending";

export type CrmWakeUpStatusView = {
  /** The local date of the record. */
  date: string;
  outcome: CrmWakeUpOutcome | "other";
  /** Items in the body that was posted. */
  items: number;
  /** Items on today's whole list. */
  total: number;
  /** When the run wrote its outcome, or claimed the day for `sending`. */
  at: string | null;
};

/** The health of the CRM itself: projection freshness, the wake-up and the sources. */
export type CrmStatusView = {
  asOf: string;
  /** The local date "today" means, `YYYY-MM-DD`. */
  dayKey: string;
  timeZone: string;
  projection: Omit<CrmProjectionStatusView, "asOf">;
  wakeUp: {
    enabled: boolean;
    /** Cron, in `timeZone`. */
    schedule: string;
    /** Today's run, or null when it has not run today. */
    today: CrmWakeUpStatusView | null;
  };
  sources: CrmSourceStatus[];
};

export type CrmMutationResult = {
  accountId: string;
  changedAt: string;
  changed: boolean;
};

export type CrmFollowUpMutationResult = CrmMutationResult & { followUpId: string };

/**
 * Whose callback a connection returns to, as the server classified it:
 * Claude's or Cursor's published callback, a loopback port on the approving
 * machine, or an address in `mcp.extraRedirectUris`.
 */
export type CrmMcpReturnKind = "claude" | "cursor" | "loopback" | "configured";

/**
 * A pending request from an MCP client to connect, as the consent screen
 * shows it.
 *
 * `clientName` is whatever the client registered itself as, so it is
 * attacker-authored text and the screen treats it as a claim. `returnsTo` is
 * the origin the authorisation code will be sent to (scheme and host for an
 * app's own scheme), and it is the part the operator can trust: registration
 * only accepts an allowed callback or a loopback address (`./mcp-oauth`). The
 * web app navigates only to an address with this origin, so an address the
 * server allowed needs no second list in the browser.
 */
export type CrmMcpConnectionView = {
  requestId: string;
  clientName: string | null;
  returnsTo: string;
  returnsToKind: CrmMcpReturnKind;
  expiresAt: string;
};

/** One agent the operator has connected, for Settings. No token, no secret. */
export type CrmMcpConnectionSummary = {
  grantId: string;
  /** What the app registered itself as: a claim, not a proof. */
  clientName: string | null;
  connectedAt: string;
  /** When the agent last renewed its access, or null if it has not yet. */
  lastRefreshedAt: string | null;
  /** When the connection lapses unless the agent uses it again. */
  expiresAt: string;
};

export type CrmMcpConnectionsView = {
  asOf: string;
  /** Newest first. */
  connections: CrmMcpConnectionSummary[];
  /** True when there were more than the list shows. */
  truncated: boolean;
};

/** The outcome of revoking a connection. `changed: false` means it was already revoked. */
export type CrmMcpRevokeView = {
  grantId: string;
  changed: boolean;
  changedAt: string;
};

/** Where the consent screen sends the browser after Approve or Deny. */
export type CrmMcpDecisionView = {
  redirectUrl: string;
};

/**
 * Mirrors `functions/src/crm/api-types.ts`: the wire contract of the
 * `crmPortalApi` callable. Change both together.
 *
 * Names drop the backend's `Crm` prefix (`CustomerListItem` here is
 * `CrmCustomerListItem` there), but every wire shape is identical field for
 * field, which is why no field here is Firestore-shaped: all instants are ISO
 * strings the server produced, and every unknown value is `null` rather than
 * `undefined`. The backend source is deliberately not imported: the web app is
 * its own package, and a type import across that boundary would drag the
 * Admin SDK's types with it. Instead `functions/contract/web-mirror.ts`
 * fails the functions typecheck when the two drift.
 *
 * A few types are the web app's own and never cross the wire: the signed-out
 * session, `SettingsView` (which adds the bundle's identity), the request
 * inputs, `PortalClient` and the fixture controls.
 *
 * `asOf` rides on every response because the server owns all date comparisons.
 * The browser never decides who needs attention.
 *
 * Money is always an integer in the currency's minor unit (cents for USD) next
 * to its lowercase ISO currency code, exactly as Stripe reports it.
 */

/** From Stripe. `signup` also covers "Stripe is not connected". */
export type CommercialState =
  | "signup"
  | "trial"
  | "paying"
  | "grace_period"
  | "lapsed";

/** From the configured activity sources. Null on a record when activity is not tracked. */
export type ProductHealth =
  | "never_active"
  | "active"
  | "quiet"
  | "dormant";

export type Priority = "urgent" | "high" | "normal";

/**
 * Why an account is on the operator's list.
 *
 * `follow_up` is the only kind a person created, which is also why it is the
 * only completable one. The other five are recalculated from current state on
 * every request and disappear when the state or the time window moves, so there
 * is nothing to complete, snooze, or dismiss.
 */
export type AttentionKind =
  | "follow_up"
  | "new_signup"
  | "new_subscription"
  | "trial_ending"
  | "grace_period"
  | "dormant_paying";

/** Demo-only data shapes. Never reachable from a production build. */
export type FixtureScenario = "normal" | "offline" | "error" | "empty";

/** Who the caller is, according to the verified token. Wire type. */
export type SessionView = {
  signedIn: true;
  uid: string;
  email: string;
  displayName: string | null;
  /**
   * The IANA time zone the CRM keeps its days in (`timeZone` in the functions
   * config). Every "today", "yesterday" and calendar week on screen uses it.
   */
  timeZone: string;
};

/**
 * Nobody is signed in. Never on the wire: the server answers that case with
 * `unauthenticated`, and the client turns it into this.
 */
export type SignedOutSession = {
  signedIn: false;
  uid: null;
  email: null;
  displayName: null;
  timeZone: null;
};

export type PortalSession = SessionView | SignedOutSession;

export type AttentionItem = {
  itemId: string;
  accountId: string;
  accountLabel: string;
  /** The address itself, or null when the account has none. */
  accountEmail: string | null;
  kind: AttentionKind;
  priority: Priority;
  reason: string;
  occurredAt: string | null;
  dueAt: string | null;
  commercialState: CommercialState;
  productHealth: ProductHealth | null;
  canComplete: boolean;
  /** Which follow-up this is, since an account can carry several. */
  followUpId: string | null;
};

export type TodayView = {
  asOf: string;
  needsYou: AttentionItem[];
  today: AttentionItem[];
  recent: AttentionItem[];
};

/**
 * The canonical, validated list query.
 *
 * `lapsed` covers both `grace_period` and `lapsed`, because these are the
 * options the operator sees. The server owns the mapping from control to state.
 */
export type CustomerQuery = {
  query: string;
  commercial: "all" | "trial" | "paying" | "lapsed";
  health: "all" | "active" | "quiet" | "dormant" | "never_active";
  sort: "attention" | "newest" | "activity" | "name";
};

/** The customer's current Stripe price, or null with no live subscription. */
export type PlanView = {
  /** Per `interval`, in the currency's minor unit. */
  amount: number;
  /** Lowercase ISO code, as Stripe reports it: `usd`, `eur`. */
  currency: string;
  interval: "day" | "week" | "month" | "year";
  /** The Stripe product name, or null when it could not be read. */
  name: string | null;
};

export type CustomerListItem = {
  accountId: string;
  displayName: string | null;
  currentEmail: string | null;
  emailAliases: string[];
  commercialState: CommercialState;
  commercialEndsAt: string | null;
  plan: PlanView | null;
  /** Null when no activity source is configured. */
  productHealth: ProductHealth | null;
  firstActivityAt: string | null;
  lastActivityAt: string | null;
  /** Null when activity is not tracked. */
  activityCount: number | null;
  /** In the last 30 days. Null when activity is not tracked. */
  recentActivityCount: number | null;
  /**
   * The Firebase Auth creation time, and null when there isn't one. Never a
   * projection timestamp: after a rebuild that would make every long-standing
   * account look like this morning's signup.
   */
  createdAt: string | null;
  subscriptionActivatedAt: string | null;
  /** Where the customer came from, read from the configured profile field. */
  source: string | null;
  trialStartedAt: string | null;
  /** The earliest pending follow-up, and how many there are. */
  followUpDueAt: string | null;
  followUpCount: number;
};

export type CustomerListView = {
  asOf: string;
  query: CustomerQuery;
  customers: CustomerListItem[];
};

/** Immutable once written. The app lists and appends; it never edits or deletes. */
export type NoteView = {
  noteId: string;
  accountId: string;
  body: string;
  createdAt: string;
};

/** One of an account's pending follow-ups. Completing one deletes it. */
export type FollowUpView = {
  followUpId: string;
  accountId: string;
  title: string;
  reason: string;
  dueAt: string;
  createdAt: string;
  updatedAt: string;
  createdVia: "portal" | "agent";
};

export type CustomerDetailView = {
  asOf: string;
  account: CustomerListItem & {
    signedUpAt: string | null;
    lastOpenedAt: string | null;
    trialEndsAt: string | null;
    /** The Stripe customer this account is matched to, or null when there is none. */
    stripeCustomerId: string | null;
  };
  /** Newest first. */
  notes: NoteView[];
  /** Pending only, soonest first. */
  followUps: FollowUpView[];
};

/** How fresh the projection is: the `settings` operation's answer. Wire type. */
export type ProjectionStatusView = {
  asOf: string;
  projectionCount: number;
  staleProjectionCount: number;
  latestProjectionAt: string | null;
};

/**
 * The server's projection status plus the app's own build identity.
 *
 * `appVersion` and `builtAt` come from the bundle, not from the API: they
 * describe the code the operator is looking at, which the server cannot know.
 * The rest comes from the callable. The time zone is on the session.
 */
export type SettingsView = ProjectionStatusView & {
  appVersion: string;
  builtAt: string;
};

/**
 * What the server says happened.
 *
 * `changed: false` is a success, not a failure: completing a follow-up that is
 * already gone is the same end state, so the second press is not an error.
 */
export type MutationResult = {
  accountId: string;
  changedAt: string;
  changed: boolean;
};

export type FollowUpMutationResult = MutationResult & { followUpId: string };

export type CreateNoteInput = {
  accountId: string;
  body: string;
};

export type AddFollowUpInput = {
  accountId: string;
  title: string;
  reason: string;
  /** A canonical ISO instant. The server rejects anything else. */
  dueAt: string;
};

/**
 * Whose callback a connection returns to, as the server classified it:
 * Claude's or Cursor's published callback, a loopback port on the approving
 * computer, or an address the CRM's configuration added.
 */
export type ConnectionReturnKind = "claude" | "cursor" | "loopback" | "configured";

/**
 * An agent asking to connect to the CRM over MCP, as the consent screen shows
 * it. Mirrors `CrmMcpConnectionView` in `functions/src/crm/api-types.ts`.
 *
 * `clientName` is what the app registered itself as, so it is a claim anyone
 * could make. `returnsTo` is the origin the approval is sent to, which the
 * server only accepts from its redirect allowlist; the screen navigates only
 * to an address with exactly this origin.
 */
export type ConnectionRequest = {
  requestId: string;
  clientName: string | null;
  returnsTo: string;
  returnsToKind: ConnectionReturnKind;
  expiresAt: string;
};

/** One connected agent, for Settings. No token and no secret. */
export type ConnectionSummary = {
  grantId: string;
  /** What the app registered itself as: a claim, not a proof. */
  clientName: string | null;
  connectedAt: string;
  /** When the agent last renewed its access, or null if it has not yet. */
  lastRefreshedAt: string | null;
  /** When the connection lapses unless the agent uses it again. */
  expiresAt: string;
};

export type ConnectionsView = {
  asOf: string;
  /** Newest first. */
  connections: ConnectionSummary[];
  truncated: boolean;
};

/** `changed: false` means the connection was already revoked. */
export type RevokeConnectionResult = {
  grantId: string;
  changed: boolean;
  changedAt: string;
};

/** Where the browser goes after Approve or Deny. */
export type ConnectionDecision = {
  redirectUrl: string;
};

/**
 * What happened to today's wake-up, as recorded in `crmWakeUps/{date}`.
 *
 * - `sent`: the webhook answered 2xx.
 * - `failed`: it answered something else, or the call never left the server.
 * - `unknown`: the call timed out or broke after it may have arrived.
 * - `empty`: nobody needed attention, so nothing was sent.
 * - `not_configured`: no webhook is set.
 * - `list_failed`: the attention list could not be built; nothing was sent.
 * - `sending`: a run's claim on the day, before its call has an answer.
 */
export type WakeUpOutcome =
  | "sent"
  | "failed"
  | "unknown"
  | "empty"
  | "not_configured"
  | "list_failed"
  | "sending";

export type WakeUpStatusView = {
  /** The local date of the record. */
  date: string;
  /** `other`: a stored value this build does not know. */
  outcome: WakeUpOutcome | "other";
  /** Items in the body that was posted. */
  items: number;
  /** Items on today's whole list. */
  total: number;
  /** When the run wrote its outcome, or claimed the day for `sending`. */
  at: string | null;
};

/** One data source and whether this deployment reads it. */
export type SourceStatus = {
  source: "firebase_auth" | "user_profiles" | "activity" | "stripe";
  /** `not_connected` means "not tracked", never zero. */
  status: "connected" | "not_connected";
  covers: string;
};

/** The health of the CRM itself: projection freshness, the wake-up and the sources. */
export type StatusView = {
  asOf: string;
  /** Today in the configured time zone, `YYYY-MM-DD`. */
  dayKey: string;
  timeZone: string;
  projection: Omit<ProjectionStatusView, "asOf">;
  wakeUp: {
    enabled: boolean;
    /** The cron expression, in `timeZone`. */
    schedule: string;
    /** Today's run, or null before it has run today. */
    today: WakeUpStatusView | null;
  };
  sources: SourceStatus[];
};

/** One day's counts, recorded by the daily refresh. No history before its first run. */
export type DailyStatsDay = {
  /** Every account in the projection. */
  accounts: number;
  byCommercialState: Record<CommercialState, number>;
  /** Accounts whose subscription is active (`paying`). Grace period is counted apart. */
  payingAccounts: number;
  trialAccounts: number;
  /** Accounts whose product health is `active`. Null when activity is not tracked, never zero. */
  activeAccounts: number | null;
  /** The local date, `YYYY-MM-DD`. */
  date: string;
  recordedAt: string;
  /** Monthly recurring revenue that morning in minor units, or null when it was not computed. */
  mrrAmount: number | null;
  /** The currency of `mrrAmount`, or null with it. */
  currency: string | null;
};

export type GrowthHistoryView = {
  asOf: string;
  /** Oldest first. */
  days: DailyStatsDay[];
  truncated: boolean;
};

/**
 * Monthly recurring revenue as the server stored it: what Stripe will bill per
 * month across active and past-due subscriptions, less running discounts, in
 * the minor unit of `currency`. Computed by the daily refresh and after each
 * Stripe subscription event.
 */
export type RevenueView = {
  mrrAmount: number;
  /** The currency the amount is in: the most common one across subscriptions. */
  currency: string;
  subscriptions: number;
  /** Of those, in the payment grace period. */
  pastDueSubscriptions: number;
  /** Live subscriptions in another currency, left out of the amount. */
  otherCurrencies: Array<{ currency: string; subscriptions: number }>;
  /** Coupons that could not be read: the amount may be high by them. */
  unreadableDiscounts: number;
  /** Metered or tiered items, left out of the amount. */
  unpricedItems: number;
  computedAt: string;
  source: "daily" | "webhook";
};

export type RevenueStatusView = {
  asOf: string;
  /** Null until the first computation, or when Stripe is not connected. */
  revenue: RevenueView | null;
};

export interface PortalClient {
  getSession(): Promise<PortalSession>;
  signIn(): Promise<PortalSession>;
  signOut(): Promise<void>;
  getToday(): Promise<TodayView>;
  listCustomers(query: CustomerQuery): Promise<CustomerListView>;
  getCustomer(accountId: string): Promise<CustomerDetailView>;
  createNote(input: CreateNoteInput): Promise<MutationResult>;
  addFollowUp(input: AddFollowUpInput): Promise<FollowUpMutationResult>;
  completeFollowUp(accountId: string, followUpId: string): Promise<MutationResult>;
  getSettings(): Promise<SettingsView>;
  getConnectionRequest(requestId: string): Promise<ConnectionRequest>;
  approveConnection(requestId: string): Promise<ConnectionDecision>;
  denyConnection(requestId: string): Promise<ConnectionDecision>;
  listConnections(): Promise<ConnectionsView>;
  revokeConnection(grantId: string): Promise<RevokeConnectionResult>;
  getStatus(): Promise<StatusView>;
  getGrowthHistory(): Promise<GrowthHistoryView>;
  getRevenueStatus(): Promise<RevenueStatusView>;
}

/**
 * Demo-only controls, deliberately off `PortalClient`.
 *
 * The production client cannot implement these, and a method on the shared
 * interface that only one implementation can honour is how a scenario switch
 * ends up shipped. They travel through their own context instead.
 */
export interface FixtureControls {
  resetFixtures(): Promise<void>;
  setFixtureScenario(scenario: FixtureScenario): Promise<void>;
}

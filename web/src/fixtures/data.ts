/**
 * The demo catalogue: a small, invented SaaS and its customers.
 *
 * Every person here is made up, and every address is on example.com,
 * example.org or example.net (reserved by RFC 2606), so nothing can reach a
 * real mailbox. The product is a fictional invoicing app for freelancers with
 * two monthly plans and one yearly plan, priced in US dollars.
 *
 * The shape mirrors the backend's collections rather than the screens:
 * accounts stand in for `crmAccounts`, and notes and follow-ups are flat lists
 * keyed by account exactly as `crmNotes` and `crmFollowUps` are. Everything a
 * screen shows that the server derives (the attention list, the row's
 * follow-up date, the revenue, the daily history) is computed by the fixture
 * client or by the builders below from these records, never stored twice. A
 * catalogue that stores its own answers can disagree with itself; this one
 * can't.
 *
 * One fixed clock. Nothing in this module reads the computer clock, so every
 * relative label in the UI and every assertion in a test is reproducible.
 */

import type {
  CommercialState,
  ConnectionRequest,
  ConnectionSummary,
  DailyStatsDay,
  FollowUpView,
  NoteView,
  PlanView,
  ProductHealth,
  WakeUpStatusView,
} from "@/lib/types";

/** A Wednesday afternoon. */
export const FIXTURE_NOW = "2026-11-25T14:00:00.000Z";

/** Built at a fixed instant on purpose: never the viewer's clock. */
export const FIXTURE_BUILT_AT = "2026-11-25T08:30:00.000Z";

export const FIXTURE_APP_VERSION = "0.1.0 (demo)";

export const OPERATOR_EMAIL = "you@example.com";
export const OPERATOR_NAME = "Sam Rivera";

const DAY_MS = 86_400_000;
const NOW_MS = Date.parse(FIXTURE_NOW);

/** Health windows, as in the functions config defaults. */
const ACTIVE_THROUGH_DAYS = 7;
const QUIET_THROUGH_DAYS = 13;

/** An instant `days` before the fixture clock, at a given hour (UTC). */
function daysAgo(days: number, hour = 10, minute = 0): string {
  const midnight = NOW_MS - (NOW_MS % DAY_MS) - days * DAY_MS;
  return new Date(midnight + hour * 3_600_000 + minute * 60_000).toISOString();
}

export const PLANS = {
  pro: { amount: 2900, currency: "usd", interval: "month", name: "Pro" },
  team: { amount: 7900, currency: "usd", interval: "month", name: "Team" },
  proYearly: { amount: 34800, currency: "usd", interval: "year", name: "Pro (yearly)" },
} as const satisfies Record<string, PlanView>;

type PlanKey = keyof typeof PLANS;

/** One projected account, as `crmAccounts/{uid}` holds it. */
export type FixtureAccount = {
  accountId: string;
  displayName: string | null;
  currentEmail: string | null;
  emailAliases: string[];
  commercialState: CommercialState;
  commercialEndsAt: string | null;
  plan: PlanView | null;
  productHealth: ProductHealth | null;
  firstActivityAt: string | null;
  lastActivityAt: string | null;
  activityCount: number | null;
  recentActivityCount: number | null;
  createdAt: string | null;
  signedUpAt: string | null;
  lastOpenedAt: string | null;
  subscriptionActivatedAt: string | null;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  source: string | null;
  stripeCustomerId: string | null;
};

export type FixtureProjectionStatus = {
  projectionCount: number;
  staleProjectionCount: number;
  latestProjectionAt: string | null;
};

/**
 * One MCP connection request, pending, so the consent screen can be seen at
 * `/connect?request=` + this id. The same 43-character shape the server mints.
 */
export const FIXTURE_CONNECTION_REQUEST_ID = "demoConnectionRequest".padEnd(43, "0");

/** A request plus the parts only the server sees: where it returns, and its state. */
export type FixtureConnection = ConnectionRequest & {
  redirectUri: string;
  state: string;
  status: "pending" | "approved" | "denied";
};

/**
 * A compact description of one customer. Days count back from the fixture
 * clock; `trialEndsIn` counts forward (negative for a trial that ended).
 */
type Seed = {
  id: string;
  name: string | null;
  email: string | null;
  state: CommercialState;
  /** Days since the Auth account was created. */
  created: number;
  source?: string;
  /** Days since the last activity, or null for none ever. */
  active: number | null;
  /** Lifetime activity count. */
  count?: number;
  plan?: PlanKey;
  /** Days since the first paid activation. */
  paidFor?: number;
  /** For a trial: days until it ends. For a signup whose trial ran out: negative. */
  trialEndsIn?: number;
  /** For lapsed: days since the subscription ended. For grace: days the grace period has left. */
  endsIn?: number;
  aliases?: string[];
};

const SEEDS: Seed[] = [
  // Paying, healthy. Rosa started paying on Monday.
  { id: "rosa-lindqvist", name: "Rosa Lindqvist", email: "rosa@lindqvist.example.net", state: "paying", created: 19, source: "newsletter", active: 0, count: 64, plan: "pro", paidFor: 2 },
  { id: "nadia-haddad", name: "Nadia Haddad", email: "nadia@example.net", state: "paying", created: 142, source: "search", active: 0, count: 812, plan: "team", paidFor: 128, aliases: ["n.haddad@studio-haddad.example.com"] },
  { id: "owen-park", name: "Owen Park", email: "owen@parkdesign.example.com", state: "paying", created: 201, source: "referral", active: 1, count: 1240, plan: "team", paidFor: 187 },
  { id: "amara-okafor", name: "Amara Okafor", email: "amara@okafor.example.org", state: "paying", created: 96, source: "search", active: 2, count: 377, plan: "pro", paidFor: 82 },
  { id: "jonas-weber", name: "Jonas Weber", email: "jonas.weber@example.com", state: "paying", created: 173, source: "podcast", active: 0, count: 902, plan: "proYearly", paidFor: 160 },
  { id: "priya-raman", name: "Priya Raman", email: "priya@ramanstudio.example.net", state: "paying", created: 61, source: "newsletter", active: 3, count: 215, plan: "pro", paidFor: 47 },
  { id: "luca-bianchi", name: "Luca Bianchi", email: "luca@bianchi.example.org", state: "paying", created: 120, source: "search", active: 5, count: 388, plan: "pro", paidFor: 106 },
  { id: "hana-sato", name: "Hana Sato", email: "hana@satotranslations.example.com", state: "paying", created: 44, source: "referral", active: 1, count: 156, plan: "pro", paidFor: 30 },
  { id: "mateo-alvarez", name: "Mateo Álvarez", email: "mateo@alvarez.example.net", state: "paying", created: 233, source: "search", active: 4, count: 1530, plan: "team", paidFor: 219 },
  { id: "chloe-martin", name: "Chloé Martin", email: "chloe@martin-photo.example.com", state: "paying", created: 27, source: "newsletter", active: 0, count: 98, plan: "pro", paidFor: 13 },
  { id: "kwame-mensah", name: "Kwame Mensah", email: "kwame@mensah.example.org", state: "paying", created: 75, source: "podcast", active: 6, count: 240, plan: "proYearly", paidFor: 61 },
  { id: "eva-novak", name: "Eva Novák", email: "eva@novak.example.com", state: "paying", created: 22, source: "search", active: 0, count: 71, plan: "pro", paidFor: 1 },
  { id: "daniel-cohen", name: "Daniel Cohen", email: "daniel@cohen-legal.example.net", state: "paying", created: 154, source: "referral", active: 2, count: 644, plan: "team", paidFor: 140 },
  // Paying, but quiet or gone quiet: the ones to call before they cancel.
  { id: "marit-solberg", name: "Marit Solberg", email: "marit@solberg.example.org", state: "paying", created: 188, source: "search", active: 16, count: 702, plan: "team", paidFor: 174 },
  { id: "felix-braun", name: "Felix Braun", email: "felix@braun.example.com", state: "paying", created: 110, source: "newsletter", active: 10, count: 290, plan: "pro", paidFor: 96 },
  { id: "sofia-rossi", name: "Sofia Rossi", email: "sofia@rossi-studio.example.net", state: "paying", created: 260, source: "search", active: 24, count: 820, plan: "proYearly", paidFor: 246 },
  // Payment failed: Yusuf's card bounced yesterday.
  { id: "yusuf-demir", name: "Yusuf Demir", email: "yusuf@demir.example.com", state: "grace_period", created: 131, source: "podcast", active: 3, count: 410, plan: "pro", paidFor: 117, endsIn: 6 },
  { id: "grace-liu", name: "Grace Liu", email: "grace@liu.example.org", state: "grace_period", created: 90, source: "search", active: 9, count: 205, plan: "pro", paidFor: 76, endsIn: 2 },
  // On trial. Tomás ends in two days and is active this week.
  { id: "tomas-ferreira", name: "Tomás Ferreira", email: "tomas@ferreira.example.net", state: "trial", created: 12, source: "referral", active: 1, count: 46, trialEndsIn: 2 },
  { id: "lotte-vermeer", name: "Lotte Vermeer", email: "lotte@vermeer.example.com", state: "trial", created: 1, source: "newsletter", active: 0, count: 5, trialEndsIn: 13 },
  { id: "ines-garcia", name: "Inés García", email: "ines@garcia.example.org", state: "trial", created: 11, source: "search", active: 9, count: 12, trialEndsIn: 3 },
  { id: "ben-carter", name: "Ben Carter", email: "ben@carterco.example.com", state: "trial", created: 9, source: "search", active: 2, count: 31, trialEndsIn: 5 },
  { id: "aiko-tanaka", name: "Aiko Tanaka", email: "aiko@tanaka.example.net", state: "trial", created: 6, source: "podcast", active: 1, count: 18, trialEndsIn: 8 },
  { id: "noah-schmidt", name: "Noah Schmidt", email: "noah@schmidt.example.com", state: "trial", created: 4, source: "search", active: null, count: 0, trialEndsIn: 10 },
  { id: "leila-farah", name: "Leila Farah", email: "leila@farah.example.org", state: "trial", created: 3, source: "referral", active: 0, count: 9, trialEndsIn: 11 },
  { id: "oscar-nilsson", name: "Oscar Nilsson", email: "oscar@nilsson.example.net", state: "trial", created: 8, source: "newsletter", active: 6, count: 7, trialEndsIn: 6 },
  // Signed up, no subscription. Ibrahim signed up on Monday.
  { id: "ibrahim-saleh", name: "Ibrahim Saleh", email: "ibrahim@saleh.example.com", state: "signup", created: 2, source: "search", active: 1, count: 3 },
  { id: "maya-singh", name: "Maya Singh", email: "maya@singh.example.org", state: "signup", created: 0, source: "podcast", active: null, count: 0 },
  { id: "unnamed-1", name: null, email: "hello@quietfox.example.net", state: "signup", created: 1, active: null, count: 0 },
  { id: "pablo-ruiz", name: "Pablo Ruiz", email: "pablo@ruiz.example.com", state: "signup", created: 5, source: "search", active: 4, count: 6 },
  { id: "zoe-adams", name: "Zoe Adams", email: "zoe@adams.example.net", state: "signup", created: 37, source: "newsletter", active: 30, count: 14, trialEndsIn: -21 },
  { id: "arjun-mehta", name: "Arjun Mehta", email: "arjun@mehta.example.org", state: "signup", created: 52, source: "search", active: null, count: 0, trialEndsIn: -36 },
  { id: "elena-popescu", name: "Elena Popescu", email: "elena@popescu.example.com", state: "signup", created: 15, source: "referral", active: 15, count: 2 },
  { id: "unnamed-2", name: null, email: null, state: "signup", created: 26, active: null, count: 0 },
  // Lapsed: they paid, then stopped.
  { id: "victor-dubois", name: "Victor Dubois", email: "victor@dubois.example.com", state: "lapsed", created: 245, source: "search", active: 41, count: 530, paidFor: 231, endsIn: 38 },
  { id: "freya-hansen", name: "Freya Hansen", email: "freya@hansen.example.org", state: "lapsed", created: 160, source: "podcast", active: 25, count: 211, paidFor: 146, endsIn: 19 },
  { id: "samir-haddad", name: "Samir Haddad", email: "samir@haddad.example.net", state: "lapsed", created: 205, source: "referral", active: 70, count: 340, paidFor: 191, endsIn: 66 },
  { id: "julia-kowalski", name: "Julia Kowalski", email: "julia@kowalski.example.com", state: "lapsed", created: 99, source: "search", active: 12, count: 120, paidFor: 85, endsIn: 9 },
  { id: "tom-becker", name: "Tom Becker", email: "tom@becker.example.org", state: "lapsed", created: 180, source: "newsletter", active: 95, count: 88, paidFor: 166, endsIn: 90 },
  { id: "ana-costa", name: "Ana Costa", email: "ana@costa.example.net", state: "lapsed", created: 70, source: "search", active: 33, count: 64, paidFor: 56, endsIn: 31 },
];

function healthFor(daysSinceActivity: number | null): ProductHealth {
  if (daysSinceActivity === null) return "never_active";
  if (daysSinceActivity <= ACTIVE_THROUGH_DAYS) return "active";
  if (daysSinceActivity <= QUIET_THROUGH_DAYS) return "quiet";
  return "dormant";
}

/** Recent activity scaled from the lifetime count, zero when the last one was over 30 days ago. */
function recentCount(seed: Seed): number {
  if (seed.active === null || seed.active > 30) return 0;
  const count = seed.count ?? 0;
  const days = Math.max(seed.created, 1);
  return Math.max(1, Math.round((count / days) * Math.min(30, days) * (seed.active > 7 ? 0.3 : 1)));
}

function accountFrom(seed: Seed): FixtureAccount {
  const createdAt = daysAgo(seed.created, 9 + (seed.id.length % 9), (seed.id.length * 7) % 60);
  const hasTrial = seed.state === "trial" || seed.trialEndsIn !== undefined || seed.paidFor !== undefined;
  const trialStartedAt = hasTrial ? createdAt : null;
  let trialEndsAt: string | null = null;
  if (seed.trialEndsIn !== undefined) {
    trialEndsAt = daysAgo(-seed.trialEndsIn, 9 + (seed.id.length % 9), (seed.id.length * 7) % 60);
  } else if (seed.paidFor !== undefined) {
    trialEndsAt = daysAgo(seed.paidFor, 9);
  }
  const subscriptionActivatedAt = seed.paidFor === undefined ? null : daysAgo(seed.paidFor, 11, 15);

  let commercialEndsAt: string | null = null;
  if (seed.state === "trial") commercialEndsAt = trialEndsAt;
  if (seed.state === "grace_period" && seed.endsIn !== undefined) commercialEndsAt = daysAgo(-seed.endsIn, 11, 15);
  if (seed.state === "lapsed" && seed.endsIn !== undefined) commercialEndsAt = daysAgo(seed.endsIn, 11, 15);
  if (seed.state === "paying" && seed.paidFor !== undefined) {
    // The current period end: the next renewal after today.
    const yearly = seed.plan === "proYearly";
    const period = yearly ? 365 : 30;
    const elapsed = seed.paidFor % period;
    commercialEndsAt = daysAgo(-(period - elapsed), 11, 15);
  }

  const live = seed.state === "paying" || seed.state === "grace_period";
  // Activity today lands in the morning, before the fixture clock's 14:00.
  const activeHour = seed.active === 0 ? 11 : 15;
  const lastActivityAt = seed.active === null ? null : daysAgo(seed.active, activeHour, 20);
  const firstActivityAt =
    seed.active === null ? null : daysAgo(Math.max(seed.active, seed.created - 1), seed.created <= 1 ? 12 : 16, 5);

  return {
    accountId: seed.id,
    displayName: seed.name,
    currentEmail: seed.email,
    emailAliases: seed.email === null ? [] : [seed.email, ...(seed.aliases ?? [])],
    commercialState: seed.state,
    commercialEndsAt,
    plan: live && seed.plan ? { ...PLANS[seed.plan] } : null,
    productHealth: healthFor(seed.active),
    firstActivityAt,
    lastActivityAt,
    activityCount: seed.count ?? 0,
    recentActivityCount: recentCount(seed),
    createdAt,
    signedUpAt: createdAt,
    lastOpenedAt: seed.active === null ? (seed.created === 0 ? createdAt : null) : daysAgo(seed.active, activeHour, 10),
    subscriptionActivatedAt,
    trialStartedAt,
    trialEndsAt,
    source: seed.source ?? null,
    // Anyone who ever started a trial or paid has a Stripe customer.
    stripeCustomerId: hasTrial ? `cus_demo${seed.id.replaceAll("-", "")}` : null,
  };
}

function accountsCatalog(): FixtureAccount[] {
  return SEEDS.map(accountFrom);
}

function notesCatalog(): NoteView[] {
  return [
    {
      noteId: "note-nadia-1",
      accountId: "nadia-haddad",
      body: "Moved her studio of four onto the Team plan. Wants recurring invoices for retainers.",
      createdAt: daysAgo(120, 15, 40),
    },
    {
      noteId: "note-nadia-2",
      accountId: "nadia-haddad",
      body: "Asked about exporting to her accountant's format. Sent the CSV guide.",
      createdAt: daysAgo(9, 10, 5),
    },
    {
      noteId: "note-tomas-1",
      accountId: "tomas-ferreira",
      body: "Sent his first eight invoices this week. Wants the import guide for his old client list.",
      createdAt: daysAgo(1, 16, 30),
    },
    {
      noteId: "note-marit-1",
      accountId: "marit-solberg",
      body: "Said in October that the team was moving to a bigger client. Usage dropped right after.",
      createdAt: daysAgo(30, 11, 0),
    },
    {
      noteId: "note-yusuf-1",
      accountId: "yusuf-demir",
      body: "Card expired. He replied that he will update it after his next client pays.",
      createdAt: daysAgo(0, 9, 10),
    },
    {
      noteId: "note-victor-1",
      accountId: "victor-dubois",
      body: "Cancelled to go in-house. Happy with the product, might come back next year.",
      createdAt: daysAgo(38, 13, 20),
    },
    {
      noteId: "note-owen-1",
      accountId: "owen-park",
      body: "Our biggest Team account. Offered to be a reference for the case study page.",
      createdAt: daysAgo(44, 14, 0),
    },
  ];
}

function followUpsCatalog(): FollowUpView[] {
  return [
    {
      followUpId: "fu-yusuf-card",
      accountId: "yusuf-demir",
      createdVia: "agent",
      title: "Check Yusuf updated his card",
      reason: "The renewal failed yesterday and the grace period ends next week.",
      dueAt: daysAgo(1, 16, 0),
      createdAt: daysAgo(1, 9, 5),
      updatedAt: daysAgo(1, 9, 5),
    },
    {
      followUpId: "fu-tomas-guide",
      accountId: "tomas-ferreira",
      createdVia: "agent",
      title: "Send Tomás the import guide",
      reason: "He asked for it during the trial; the trial ends on Friday.",
      dueAt: daysAgo(0, 17, 0),
      createdAt: daysAgo(1, 16, 31),
      updatedAt: daysAgo(1, 16, 31),
    },
    {
      followUpId: "fu-marit-call",
      accountId: "marit-solberg",
      createdVia: "portal",
      title: "Call Marit about her team's plans",
      reason: "Paying for Team, no activity for over two weeks.",
      dueAt: daysAgo(0, 15, 30),
      createdAt: daysAgo(3, 11, 0),
      updatedAt: daysAgo(3, 11, 0),
    },
    {
      followUpId: "fu-nadia-export",
      accountId: "nadia-haddad",
      createdVia: "portal",
      title: "Ask Nadia how the accountant export went",
      reason: "She was trying it at month end.",
      dueAt: daysAgo(-6, 10, 0),
      createdAt: daysAgo(9, 10, 6),
      updatedAt: daysAgo(9, 10, 6),
    },
    {
      followUpId: "fu-victor-return",
      accountId: "victor-dubois",
      createdVia: "agent",
      title: "Check in with Victor about coming back",
      reason: "He said he might return in the new year.",
      dueAt: daysAgo(-40, 10, 0),
      createdAt: daysAgo(38, 13, 25),
      updatedAt: daysAgo(38, 13, 25),
    },
  ];
}

function projectionCatalog(accounts: readonly FixtureAccount[]): FixtureProjectionStatus {
  return {
    projectionCount: accounts.length,
    staleProjectionCount: 0,
    latestProjectionAt: daysAgo(0, 13, 52),
  };
}

function connectionsCatalog(): FixtureConnection[] {
  return [
    {
      requestId: FIXTURE_CONNECTION_REQUEST_ID,
      clientName: "Claude",
      returnsTo: "https://claude.ai",
      returnsToKind: "claude",
      // Ten minutes after FIXTURE_NOW, as the server sets it.
      expiresAt: new Date(NOW_MS + 10 * 60_000).toISOString(),
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      state: "demo-state",
      status: "pending",
    },
  ];
}

/** Two agents already connected: one in daily use, one that has not renewed yet. */
function agentsCatalog(): ConnectionSummary[] {
  return [
    {
      grantId: "demoAgentClaude".padEnd(43, "0"),
      clientName: "Claude",
      connectedAt: daysAgo(21, 8, 40),
      lastRefreshedAt: daysAgo(0, 9, 1),
      expiresAt: new Date(Date.parse(daysAgo(0, 9, 1)) + 30 * 86_400_000).toISOString(),
    },
    {
      grantId: "demoAgentCursor".padEnd(43, "0"),
      clientName: "Cursor",
      connectedAt: daysAgo(2, 16, 5),
      lastRefreshedAt: null,
      expiresAt: new Date(Date.parse(daysAgo(2, 16, 5)) + 30 * 86_400_000).toISOString(),
    },
  ];
}

/** What a plan is worth per month, in cents. */
export function monthlyAmount(plan: PlanView): number {
  switch (plan.interval) {
    case "year":
      return Math.round(plan.amount / 12);
    case "week":
      return Math.round((plan.amount * 52) / 12);
    case "day":
      return Math.round((plan.amount * 365) / 12);
    case "month":
      return plan.amount;
  }
}

/**
 * The commercial state a seed was in at the end of a past day, replayed from
 * its dates. Only used to draw the recorded history, so the chart ends exactly
 * where today's counts are.
 */
function stateOn(seed: Seed, dayEndMs: number): CommercialState | null {
  const createdMs = NOW_MS - seed.created * DAY_MS;
  if (createdMs > dayEndMs) return null;
  const paidMs = seed.paidFor === undefined ? null : NOW_MS - seed.paidFor * DAY_MS;
  if (paidMs !== null && paidMs <= dayEndMs) {
    if (seed.state === "lapsed" && seed.endsIn !== undefined && NOW_MS - seed.endsIn * DAY_MS <= dayEndMs) {
      return "lapsed";
    }
    if (seed.state === "grace_period" && seed.endsIn !== undefined) {
      // The renewal failed a week before the grace period ends.
      const failedMs = NOW_MS + (seed.endsIn - 7) * DAY_MS;
      return failedMs <= dayEndMs ? "grace_period" : "paying";
    }
    return "paying";
  }
  if (seed.state === "trial" || paidMs !== null) return "trial";
  if (seed.trialEndsIn !== undefined) {
    const endsMs = NOW_MS + seed.trialEndsIn * DAY_MS;
    return endsMs > dayEndMs ? "trial" : "signup";
  }
  return "signup";
}

/**
 * Whether a seed counted as active at the end of a past day, `back` days
 * before the fixture clock. The demo only knows first and last activity, so
 * it assumes steady use in between: active while inside that span, and for
 * the health window after the last activity.
 */
function activeOn(seed: Seed, back: number): boolean {
  if (seed.active === null || back > seed.created) return false;
  const firstBack = Math.max(seed.active, seed.created - 1);
  if (back > firstBack) return false;
  return back >= seed.active || seed.active - back <= ACTIVE_THROUGH_DAYS;
}

/** The plan a seed paid for on a past day, for the recorded revenue. */
function planOn(seed: Seed): PlanView {
  return PLANS[seed.plan ?? "pro"];
}

/**
 * Sixty mornings of the daily count, ending today, replayed from the customer
 * records so Growth's paying card and Home's revenue change agree with the
 * list. Revenue joined the record a little after the counts did, so the
 * oldest days carry none: the chart has to cope with that honestly.
 */
function dailyStatsCatalog(): DailyStatsDay[] {
  const days: DailyStatsDay[] = [];
  for (let back = 59; back >= 0; back -= 1) {
    const date = daysAgo(back, 0).slice(0, 10);
    // The count runs early in the morning and describes the day before's end.
    const asAtMs = Date.parse(`${date}T04:30:00.000Z`);
    const byCommercialState: Record<CommercialState, number> = {
      signup: 0,
      trial: 0,
      paying: 0,
      grace_period: 0,
      lapsed: 0,
    };
    let mrr = 0;
    let accounts = 0;
    let activeAccounts = 0;
    for (const seed of SEEDS) {
      const state = stateOn(seed, asAtMs);
      if (state === null) continue;
      accounts += 1;
      byCommercialState[state] += 1;
      if (activeOn(seed, back)) activeAccounts += 1;
      if (state === "paying" || state === "grace_period") mrr += monthlyAmount(planOn(seed));
    }
    const revenueRecorded = back <= 45;
    days.push({
      date,
      recordedAt: `${date}T04:31:12.000Z`,
      accounts,
      byCommercialState,
      payingAccounts: byCommercialState.paying,
      trialAccounts: byCommercialState.trial,
      activeAccounts,
      mrrAmount: revenueRecorded ? mrr : null,
      currency: revenueRecorded ? "usd" : null,
    });
  }
  return days;
}

/** This morning's wake-up: the agent was called at 09:00 with five accounts. */
function wakeUpCatalog(): WakeUpStatusView {
  return { date: FIXTURE_NOW.slice(0, 10), outcome: "sent", items: 5, total: 5, at: daysAgo(0, 9, 0) };
}

export type FixtureCatalog = {
  accounts: FixtureAccount[];
  notes: NoteView[];
  followUps: FollowUpView[];
  projection: FixtureProjectionStatus;
  connections: FixtureConnection[];
  /** Connected agents, newest first. */
  agents: ConnectionSummary[];
  dailyStats: DailyStatsDay[];
  wakeUp: WakeUpStatusView | null;
};

export function createFixtureCatalog(): FixtureCatalog {
  const accounts = accountsCatalog();
  return {
    accounts,
    notes: notesCatalog(),
    followUps: followUpsCatalog(),
    projection: projectionCatalog(accounts),
    connections: connectionsCatalog(),
    agents: agentsCatalog(),
    dailyStats: dailyStatsCatalog(),
    wakeUp: wakeUpCatalog(),
  };
}

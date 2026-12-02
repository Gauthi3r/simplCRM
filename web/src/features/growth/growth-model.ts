/**
 * Growth's numbers: the range, the weekly (or monthly) sign-ups and first
 * paid activations, the paying-customers series, the sign-up to paying funnel
 * and the sentence the page opens with.
 *
 * Everything is derived in the browser from the customer list (the same
 * response Customers renders, so the two screens cannot disagree) plus the
 * recorded daily counts (`getGrowthHistory`).
 *
 * The rules this file keeps:
 *
 * - **Complete periods only.** Buckets are calendar weeks (Monday 00:00) or
 *   months in the CRM's time zone. The bucket under way is built, then cut by
 *   `completePeriodsOnly`, and its counts become the "so far" sentence. A
 *   part-week drawn beside full ones always reads as a drop.
 * - **No delta of a total.** The app holds today's state and dated facts
 *   per account, not a history of totals. Sign-ups and first paid
 *   activations are dated facts, so they can be counted per week. The paying
 *   count has a history only where `crmDailyStats` recorded it; until there
 *   are two recorded days, the card shows the cumulative count of first paid
 *   activations instead, captioned as exactly that (it never goes down,
 *   because a cancellation is not a dated fact the list carries).
 * - **Survivorship.** An erased account leaves the list, so every bucket is
 *   "accounts still on the books that signed up that week".
 * - **Complete windows.** The funnel and the headline rate use cohort
 *   definitions (first activity by day 7, paid by day 21, dates observed
 *   between sign-up and now) and only weekly cohorts whose 21 days are up for
 *   every customer in them. A newer customer who already pays is pending,
 *   not a success, or the rate would flatter itself.
 *
 * Pure: every function takes `asOf` and the time zone, and reads no clock.
 */

import { completePeriodsOnly } from "@/components/page/chart-frame";
import { countPhrase } from "@/components/page/page-headline";
import { shareOf } from "@/features/growth/stats";
import {
  addDays,
  addMonths,
  dayMonthLabel,
  dayMonthYearLabel,
  firstOfMonth,
  mondayOf,
  monthShortLabel,
  monthYearLabel,
  dateOf,
  startMs,
} from "@/features/growth/calendar";
import type { CustomerListItem, DailyStatsDay } from "@/lib/types";

const DAY_MS = 86_400_000;

// ---------- range ----------

export type GrowthRange = "4w" | "12w" | "all";

export const RANGE_OPTIONS = [
  { id: "4w", label: "4 Weeks" },
  { id: "12w", label: "12 Weeks" },
  { id: "all", label: "All Time" },
] as const satisfies ReadonlyArray<{ id: GrowthRange; label: string }>;

const RANGE_WEEKS: Record<Exclude<GrowthRange, "all">, number> = { "4w": 4, "12w": 12 };

/** "4 weeks", "12 weeks", or null for All time. */
export function rangeWeeksPhrase(range: GrowthRange): string | null {
  return range === "all" ? null : `${RANGE_WEEKS[range]} weeks`;
}

function asOfMs(asOf: string): number {
  const ms = Date.parse(asOf);
  if (!Number.isFinite(ms)) {
    throw new Error("asOf must be a valid ISO instant");
  }
  return ms;
}

function millisOrNull(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** Monday of the week under way at `asOf`. */
export function currentWeekStart(asOf: string, timeZone: string): string {
  return mondayOf(dateOf(asOfMs(asOf), timeZone));
}

/**
 * The first date the range covers: the Monday N complete weeks before the
 * week under way. Null for All time.
 */
export function rangeStartDate(range: GrowthRange, asOf: string, timeZone: string): string | null {
  if (range === "all") return null;
  return addDays(currentWeekStart(asOf, timeZone), -7 * RANGE_WEEKS[range]);
}

// ---------- sign-ups and first paid activations per period ----------

export type ActivityBucket = {
  /** Calendar date the bucket starts on. */
  date: string;
  startsAt: string;
  /** Exclusive end, for `completePeriodsOnly`. */
  endsAt: string;
  /** Axis tick: "17 Aug" or "Aug". */
  label: string;
  /** Long form: "Week of 17 Aug 2026" or "August 2026". */
  title: string;
  signups: number;
  subscriptions: number;
};

export type ActivityCounts = { signups: number; subscriptions: number };

export type ActivitySeries = {
  period: "week" | "month";
  /** Complete periods only, oldest first. */
  buckets: ActivityBucket[];
  /** Sum of the plotted buckets. */
  totals: ActivityCounts;
  /** The period under way: counted, never plotted. */
  soFar: ActivityCounts;
  /** Before the first plotted bucket. Always zero for All time. */
  earlier: ActivityCounts;
  /** Accounts with no usable sign-up time. */
  undated: number;
};

/** All time shows at least this many complete months, zero-filled. */
const MIN_MONTHS = 6;

function bucketDates(
  range: GrowthRange,
  asOf: string,
  customers: readonly CustomerListItem[],
  timeZone: string,
): string[] {
  const now = asOfMs(asOf);
  const today = dateOf(now, timeZone);

  if (range !== "all") {
    const current = mondayOf(today);
    return Array.from({ length: RANGE_WEEKS[range] + 1 }, (_, index) =>
      addDays(current, -7 * (RANGE_WEEKS[range] - index)),
    );
  }

  const current = firstOfMonth(today);
  let first = addMonths(current, -MIN_MONTHS);
  for (const customer of customers) {
    for (const iso of [customer.createdAt, customer.subscriptionActivatedAt]) {
      const ms = millisOrNull(iso);
      if (ms === null || ms > now) continue;
      const month = firstOfMonth(dateOf(ms, timeZone));
      if (month < first) first = month;
    }
  }

  const dates: string[] = [];
  for (let month = first; month <= current; month = addMonths(month, 1)) {
    dates.push(month);
  }
  return dates;
}

function emptyBucket(date: string, next: string, period: "week" | "month", timeZone: string): ActivityBucket {
  return {
    date,
    startsAt: new Date(startMs(date, timeZone)).toISOString(),
    endsAt: new Date(startMs(next, timeZone)).toISOString(),
    label: period === "week" ? dayMonthLabel(date) : monthShortLabel(date),
    title: period === "week" ? `Week of ${dayMonthYearLabel(date)}` : monthYearLabel(date),
    signups: 0,
    subscriptions: 0,
  };
}

function sumCounts(rows: readonly ActivityBucket[]): ActivityCounts {
  return {
    signups: rows.reduce((total, row) => total + row.signups, 0),
    subscriptions: rows.reduce((total, row) => total + row.subscriptions, 0),
  };
}

/**
 * Sign-ups (every account still on the books, by its Auth creation time) and
 * first paid activations, per week for 4 and 12 weeks, per month for All
 * time.
 */
export function activitySeries(
  customers: readonly CustomerListItem[],
  asOf: string,
  range: GrowthRange,
  timeZone: string,
): ActivitySeries {
  const accounts = customers;
  const period = range === "all" ? "month" : "week";
  const dates = bucketDates(range, asOf, accounts, timeZone);
  const last = dates.at(-1) ?? currentWeekStart(asOf, timeZone);
  const afterLast = period === "week" ? addDays(last, 7) : addMonths(last, 1);
  const all = dates.map((date, index) => emptyBucket(date, dates[index + 1] ?? afterLast, period, timeZone));
  const starts = all.map((bucket) => Date.parse(bucket.startsAt));
  const firstStart = starts[0] ?? 0;

  const earlier: ActivityCounts = { signups: 0, subscriptions: 0 };
  let undated = 0;

  const place = (ms: number, key: keyof ActivityCounts) => {
    if (ms < firstStart) {
      earlier[key] += 1;
      return;
    }
    // A time a moment ahead of `asOf` (Auth's clock is not ours) belongs to
    // the period under way, which is the last bucket.
    let index = starts.length - 1;
    while (index > 0 && (starts[index] ?? 0) > ms) index -= 1;
    const bucket = all[index];
    if (bucket) bucket[key] += 1;
  };

  for (const customer of accounts) {
    const created = millisOrNull(customer.createdAt);
    if (created === null) {
      undated += 1;
    } else {
      place(created, "signups");
    }
    const paid = millisOrNull(customer.subscriptionActivatedAt);
    if (paid !== null) place(paid, "subscriptions");
  }

  const buckets = completePeriodsOnly(all, asOf);
  const unfinished = all.slice(buckets.length);
  return { period, buckets, totals: sumCounts(buckets), soFar: sumCounts(unfinished), earlier, undated };
}

/** "5 sign-ups, 1 subscription.", stated even at zero. */
export function soFarSentence(soFar: ActivityCounts): string {
  return `${countPhrase(soFar.signups, "sign-up", "sign-ups")}, ${countPhrase(
    soFar.subscriptions,
    "subscription",
    "subscriptions",
  )}.`;
}

/**
 * What the chart leaves out, so it reconciles against the totals below:
 * "For accounts still on the books. 4 sign-ups and 1 subscription earlier, 1
 * sign-up without a date."
 */
export function activityFootnote(series: ActivitySeries): string {
  const parts: string[] = [];
  const { signups, subscriptions } = series.earlier;
  if (signups > 0 || subscriptions > 0) {
    const phrases = [
      signups > 0 ? countPhrase(signups, "sign-up", "sign-ups") : null,
      subscriptions > 0 ? countPhrase(subscriptions, "subscription", "subscriptions") : null,
    ].filter((phrase): phrase is string => phrase !== null);
    parts.push(`${phrases.join(" and ")} earlier`);
  }
  if (series.undated > 0) {
    parts.push(`${countPhrase(series.undated, "sign-up", "sign-ups")} without a date`);
  }
  if (parts.length === 0) return "For accounts still on the books.";
  const rest = parts.join(", ");
  return `For accounts still on the books. ${rest.charAt(0).toUpperCase()}${rest.slice(1)}.`;
}

// ---------- paying customers over time ----------

export type PayingPoint = { key: string; label: string; title: string; value: number };

export type PayingSeries =
  | {
      kind: "recorded";
      points: PayingPoint[];
      /** First recorded day overall, for "Recorded daily since". */
      since: string;
      first: { date: string; value: number };
      last: { date: string; value: number };
    }
  | { kind: "cumulative"; period: "week" | "month"; points: PayingPoint[] };

/**
 * The recorded daily paying count once it has two complete days in the
 * range (days before today), else the cumulative count of first paid
 * activations at the end of each complete bucket of `activity`.
 */
export function payingSeries(
  days: readonly DailyStatsDay[],
  customers: readonly CustomerListItem[],
  asOf: string,
  range: GrowthRange,
  activity: ActivitySeries,
  timeZone: string,
): PayingSeries {
  const today = dateOf(asOfMs(asOf), timeZone);
  const from = range === "all" ? null : addDays(today, -7 * RANGE_WEEKS[range]);
  const complete = days.filter((day) => day.date < today);
  const recorded = complete.filter((day) => from === null || day.date >= from);
  const first = recorded[0];
  const last = recorded.at(-1);
  const since = complete[0]?.date;

  if (recorded.length >= 2 && first && last && since) {
    return {
      kind: "recorded",
      since,
      first: { date: first.date, value: first.payingAccounts },
      last: { date: last.date, value: last.payingAccounts },
      points: recorded.map((day) => ({
        key: day.date,
        label: dayMonthLabel(day.date),
        title: dayMonthYearLabel(day.date),
        value: day.payingAccounts,
      })),
    };
  }

  const activations = customers
    .map((customer) => millisOrNull(customer.subscriptionActivatedAt))
    .filter((ms): ms is number => ms !== null);

  return {
    kind: "cumulative",
    period: activity.period,
    points: activity.buckets.map((bucket) => {
      const end = Date.parse(bucket.endsAt);
      return {
        key: bucket.date,
        label: bucket.label,
        title: bucket.title,
        value: activations.filter((ms) => ms < end).length,
      };
    }),
  };
}

export function payingCaption(series: PayingSeries): string {
  if (series.kind === "recorded") {
    return `Recorded daily since ${dayMonthYearLabel(series.since)}`;
  }
  return `Cumulative first paid activations, by complete ${series.period}`;
}

/**
 * The change between the first and last recorded day in the range, with both
 * dates named. Only for the recorded series: a change in a total is a number
 * only the daily record supports.
 */
export function recordedChangeSentence(series: PayingSeries): string | null {
  if (series.kind !== "recorded") return null;
  const change = series.last.value - series.first.value;
  const dates = `from ${dayMonthLabel(series.first.date)} to ${dayMonthLabel(series.last.date)}`;
  if (change === 0) return `No change ${dates}.`;
  return `${change > 0 ? "Up" : "Down"} ${Math.abs(change)} ${dates}.`;
}

// ---------- the funnel: from sign-up to paying ----------

export type FunnelStepKey = "signed_up" | "trial" | "used" | "paid";

export type FunnelStep = {
  key: FunnelStepKey;
  label: string;
  count: number;
  /** Whole-percent share of the customers who signed up. */
  share: number;
};

export type Funnel = {
  steps: FunnelStep[];
  /** Customers counted: signed up in a complete-window cohort week of the range. */
  customers: number;
  /** Customers from the range's complete weeks whose 21 days are not up yet. */
  pending: number;
  /** Counted customers paying today with no payment date, so not in Paid by day 21. */
  undatedPaid: number;
};

const FUNNEL_LABELS: Record<FunnelStepKey, string> = {
  signed_up: "Signed up",
  trial: "Started a trial",
  used: "Active by day 7",
  paid: "Paid by day 21",
};

const FUNNEL_ORDER: readonly FunnelStepKey[] = ["signed_up", "trial", "used", "paid"];

/**
 * Customers from the range's complete weeks, keeping only weekly cohorts
 * whose 21 days are up for everyone in them: a week is in when its last day
 * plus 21 days is behind `asOf`.
 *
 * Steps are evidence: a trial is a trial or payment date (a customer can pay
 * without a trial); a first activity and a payment count only when dated
 * between sign-up and `asOf`, within 7 and 21 days. Shares are of everyone
 * who signed up, so a payer who never used the product cannot push a step
 * over 100%.
 */
export function signupFunnel(
  customers: readonly CustomerListItem[],
  asOf: string,
  range: GrowthRange,
  timeZone: string,
): Funnel {
  const now = asOfMs(asOf);
  const today = dateOf(now, timeZone);
  const currentStart = startMs(mondayOf(today), timeZone);
  // The latest week boundary E with E + 21 days on or before today.
  const eligibleEnd = startMs(mondayOf(addDays(today, -21)), timeZone);
  const startDate = rangeStartDate(range, asOf, timeZone);
  const rangeStart = startDate === null ? Number.NEGATIVE_INFINITY : startMs(startDate, timeZone);

  const counts: Record<FunnelStepKey, number> = { signed_up: 0, trial: 0, used: 0, paid: 0 };
  let pending = 0;
  let undatedPaid = 0;

  for (const customer of customers) {
    const created = millisOrNull(customer.createdAt);
    if (created === null || created < rangeStart || created >= currentStart) continue;
    if (created >= eligibleEnd) {
      pending += 1;
      continue;
    }

    const observed = (iso: string | null): number | null => {
      const ms = millisOrNull(iso);
      return ms !== null && ms >= created && ms <= now ? ms : null;
    };
    const used = observed(customer.firstActivityAt);
    const paid = observed(customer.subscriptionActivatedAt);

    counts.signed_up += 1;
    if (observed(customer.trialStartedAt) !== null || paid !== null) counts.trial += 1;
    if (used !== null && used <= created + 7 * DAY_MS) counts.used += 1;
    if (paid !== null && paid <= created + 21 * DAY_MS) counts.paid += 1;
    if (
      paid === null &&
      (customer.commercialState === "paying" || customer.commercialState === "grace_period")
    ) {
      undatedPaid += 1;
    }
  }

  return {
    customers: counts.signed_up,
    pending,
    undatedPaid,
    steps: FUNNEL_ORDER.map((key) => ({
      key,
      label: FUNNEL_LABELS[key],
      count: counts[key],
      share: shareOf(counts[key], counts.signed_up),
    })),
  };
}

/** "Customers who signed up in the last 12 weeks, in weeks whose 21 days are up." */
export function funnelCaption(range: GrowthRange): string {
  const weeks = rangeWeeksPhrase(range);
  return weeks === null
    ? "Every customer whose sign-up week ended at least 21 days ago."
    : `Customers who signed up in the last ${weeks}, in weeks whose 21 days are up.`;
}

// ---------- the headline ----------

export type GrowthHeadline = { answer: string; secondary: string };

/**
 * "16 paying customers." then the share of customers who paid within 21
 * days, from the same complete cohorts the funnel draws. Where no cohort is
 * complete it says that instead of a rate.
 */
export function growthHeadline(paying: number, funnel: Funnel, range: GrowthRange): GrowthHeadline {
  const answer = `${countPhrase(paying, "paying customer", "paying customers", "No paying customers")}${
    paying === 0 ? " right now." : "."
  }`;

  const weeks = rangeWeeksPhrase(range);
  const from = weeks === null ? "" : ` from the last ${weeks}`;
  const paid = funnel.steps.find((step) => step.key === "paid")?.count ?? 0;
  const { customers, pending } = funnel;

  let secondary: string;
  if (customers === 0) {
    if (pending === 0) {
      secondary =
        weeks === null ? "No customer has reached day 21 yet." : `No customer signed up in the last ${weeks}.`;
    } else if (pending === 1) {
      secondary = `The 1 customer${from} has not reached day 21 yet.`;
    } else {
      secondary = `None of the ${pending} customers${from} has reached day 21 yet.`;
    }
  } else if (customers === 1) {
    secondary = `The 1 customer${from} ${paid === 1 ? "paid" : "did not pay"} within 21 days of signing up.`;
  } else if (paid === 0) {
    secondary = `None of the ${customers} customers${from} paid within 21 days of signing up.`;
  } else {
    secondary = `${paid} of ${customers} customers${from} paid within 21 days of signing up.`;
  }

  return { answer, secondary };
}

// ---------- sources in range ----------

/** The accounts the sources table counts: signed up within the range, so far included. */
export function inRange(
  customers: readonly CustomerListItem[],
  asOf: string,
  range: GrowthRange,
  timeZone: string,
): CustomerListItem[] {
  const startDate = rangeStartDate(range, asOf, timeZone);
  if (startDate === null) return [...customers];
  const start = startMs(startDate, timeZone);
  return customers.filter((customer) => {
    const created = millisOrNull(customer.createdAt);
    return created !== null && created >= start;
  });
}


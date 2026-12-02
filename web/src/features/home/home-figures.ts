/**
 * Home's numbers: the opening sentence and the four stat cards.
 *
 * Everything is derived in the browser from the customer list, the same
 * cached response Customers and Growth render, so the three screens can never
 * disagree.
 *
 * Honest numbers only:
 * - A time series counts complete days in the CRM's time zone. "Last 7 days"
 *   is the seven days that ended at midnight, never today so far, and the
 *   sparkline ends at yesterday.
 * - A delta is allowed only between two periods of dated facts: sign-ups (the
 *   Auth creation time) and first paid activations. There is no history of
 *   totals here, so "Paying Customers" and "Trials Ending" carry no delta.
 * - Like every chart over the list, a count is of accounts still on the books:
 *   an erased account leaves the list and the count with it.
 *
 * Pure: every function takes `asOf` and the time zone, and reads no clock.
 */

import { countPhrase } from "@/components/page";
import { formatMoney } from "@/lib/money";
import type { CustomerListItem, RevenueView } from "@/lib/types";
import { dateAfterDaysIn, dateKeyIn, startOfDateIn } from "@/lib/zoned-time";

/** Days in a stat card's period, and in the period it is compared with. */
export const STAT_DAYS = 7;

const DAY_MS = 86_400_000;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function millisOrNull(iso: string | null | undefined): number | null {
  if (typeof iso !== "string") return null;
  const millis = Date.parse(iso);
  return Number.isNaN(millis) ? null : millis;
}

/** The calendar date of an instant in the zone, `YYYY-MM-DD`, or null when it will not parse. */
export function dayKeyIn(instant: string | null | undefined, timeZone: string): string | null {
  if (millisOrNull(instant) === null) return null;
  return dateKeyIn(instant as string, timeZone);
}

/** Noon UTC on a day key: a fixed instant to read the date's own weekday and month from. */
function keyNoon(dayKey: string): Date {
  return new Date(`${dayKey}T12:00:00.000Z`);
}

/** "Tuesday 10 November", for the line above the sentence. */
export function longDayLabel(dayKey: string): string {
  const date = keyNoon(dayKey);
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** "Mon 17 Aug", for a sparkline's hidden values. */
export function shortDayLabel(dayKey: string): string {
  const date = keyNoon(dayKey);
  return `${WEEKDAYS[date.getUTCDay()]?.slice(0, 3)} ${date.getUTCDate()} ${MONTHS[
    date.getUTCMonth()
  ]?.slice(0, 3)}`;
}

/** Whole calendar days from one key to another (later minus earlier). */
export function daysBetweenKeys(fromKey: string, toKey: string): number {
  return Math.round((keyNoon(toKey).getTime() - keyNoon(fromKey).getTime()) / DAY_MS);
}

// ---------- dated counts: sign-ups and first paid activations ----------

export type DayCount = { dayKey: string; label: string; count: number };

export type DatedCount = {
  /** The last 7 complete days, oldest first, ending yesterday. */
  days: DayCount[];
  /** Sum of `days`. */
  total: number;
  /** The 7 complete days before those. */
  previousTotal: number;
  /** `total - previousTotal`: two periods of dated facts, so it may be shown. */
  delta: number;
  /**
   * From yesterday 00:00 to now. A timestamp a few seconds ahead of `asOf`
   * (another machine's clock) counts as now rather than as nothing.
   */
  sinceYesterday: number;
};

/**
 * Counts a list of dated facts by day in the zone. Null or unparseable
 * instants are left out, as they cannot be placed in a day.
 */
export function datedCount(
  instants: ReadonlyArray<string | null>,
  asOf: string,
  timeZone: string,
): DatedCount {
  // Offsets 1..7 are the last seven days, 8..14 the seven before.
  const keyIndex = new Map<string, number>();
  for (let offset = 1; offset <= STAT_DAYS * 2; offset += 1) {
    keyIndex.set(dateAfterDaysIn(asOf, -offset, timeZone), offset);
  }
  const yesterdayStartMs = Date.parse(startOfDateIn(dateAfterDaysIn(asOf, -1, timeZone), timeZone));

  const counts = Array.from({ length: STAT_DAYS + 1 }, () => 0);
  let previousTotal = 0;
  let sinceYesterday = 0;

  for (const instant of instants) {
    const millis = millisOrNull(instant);
    if (millis === null) continue;

    if (millis >= yesterdayStartMs) sinceYesterday += 1;

    const offset = keyIndex.get(dateKeyIn(instant as string, timeZone));
    if (offset === undefined) continue;
    if (offset <= STAT_DAYS) {
      counts[offset] = (counts[offset] ?? 0) + 1;
    } else {
      previousTotal += 1;
    }
  }

  const days: DayCount[] = [];
  for (let offset = STAT_DAYS; offset >= 1; offset -= 1) {
    const dayKey = dateAfterDaysIn(asOf, -offset, timeZone);
    days.push({ dayKey, label: shortDayLabel(dayKey), count: counts[offset] ?? 0 });
  }
  const total = days.reduce((sum, day) => sum + day.count, 0);

  return { days, total, previousTotal, delta: total - previousTotal, sinceYesterday };
}

/** "+4 on last week", "2 fewer than last week", "Same as last week". */
export function deltaText(delta: number): string {
  if (delta > 0) return `+${delta} on last week`;
  if (delta < 0) return `${-delta} fewer than last week`;
  return "Same as last week";
}

export function signupCount(
  customers: readonly CustomerListItem[],
  asOf: string,
  timeZone: string,
): DatedCount {
  return datedCount(
    customers.map((customer) => customer.createdAt),
    asOf,
    timeZone,
  );
}

/**
 * By the first paid activation date, whatever the account's state today: a
 * subscription that started and has since lapsed still started that day.
 */
export function subscriptionCount(
  customers: readonly CustomerListItem[],
  asOf: string,
  timeZone: string,
): DatedCount {
  return datedCount(
    customers.map((customer) => customer.subscriptionActivatedAt),
    asOf,
    timeZone,
  );
}

// ---------- paying customers and monthly revenue ----------

export type PayingFigure = {
  /** Accounts paying now (`paying`). The grace period is counted apart. */
  paying: number;
  /** Accounts whose payment failed and whose grace period is running. */
  failing: number;
  /**
   * What Stripe will bill per month, as the server last computed it, or null
   * when it never has (or Stripe is not connected).
   */
  mrr: { amount: number; currency: string } | null;
};

export function payingFigure(
  customers: readonly CustomerListItem[],
  revenue: RevenueView | null | undefined,
): PayingFigure {
  let paying = 0;
  let failing = 0;
  for (const customer of customers) {
    if (customer.commercialState === "paying") paying += 1;
    if (customer.commercialState === "grace_period") failing += 1;
  }
  return {
    paying,
    failing,
    mrr: revenue ? { amount: revenue.mrrAmount, currency: revenue.currency } : null,
  };
}

/**
 * What the amount leaves out, when anything: coupons the server could not
 * read (the amount may be high), subscriptions in another currency, items
 * with no flat price. Null when the figure is whole.
 */
export function revenueCaveat(revenue: RevenueView | null | undefined): string | null {
  if (!revenue) return null;
  const parts: string[] = [];
  if (revenue.unreadableDiscounts > 0) {
    parts.push(
      `${countPhrase(revenue.unreadableDiscounts, "discount", "discounts")} could not be read, so it may be a little high.`,
    );
  }
  const others = revenue.otherCurrencies.reduce((sum, entry) => sum + entry.subscriptions, 0);
  if (others > 0) {
    const codes = revenue.otherCurrencies.map((entry) => entry.currency.toUpperCase()).join(" and ");
    parts.push(`${countPhrase(others, "subscription", "subscriptions")} in ${codes} not included.`);
  }
  if (revenue.unpricedItems > 0) {
    parts.push(`${countPhrase(revenue.unpricedItems, "item", "items")} with no fixed price not included.`);
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

/** "$1,234 a month · 2 failing", "$1,234 a month", or "None failing" without revenue. */
export function payingSubText(figure: PayingFigure): string {
  const failing = figure.failing > 0 ? `${figure.failing} failing` : null;
  if (figure.mrr === null) return failing ?? "None failing";
  const money = `${formatMoney(figure.mrr.amount, figure.mrr.currency)} a month`;
  return failing ? `${money} · ${failing}` : money;
}

// ---------- trials ending ----------

export type TrialsEnding = {
  total: number;
  /** Active recently. */
  active: number;
  /** Used it, then stopped (quiet or dormant). */
  quiet: number;
  /** No activity yet, or activity not tracked. */
  notStarted: number;
};

/** Trials whose end falls after now and within the next 7 days (7 × 24 hours). */
export function trialsEnding(
  customers: readonly CustomerListItem[],
  asOf: string,
): TrialsEnding {
  const asOfMs = Date.parse(asOf);
  const result: TrialsEnding = { total: 0, active: 0, quiet: 0, notStarted: 0 };

  for (const customer of customers) {
    if (customer.commercialState !== "trial") continue;
    const endsMs = millisOrNull(customer.commercialEndsAt);
    if (endsMs === null || endsMs <= asOfMs || endsMs > asOfMs + STAT_DAYS * DAY_MS) continue;

    result.total += 1;
    if (customer.productHealth === "active") result.active += 1;
    else if (customer.productHealth === "quiet" || customer.productHealth === "dormant") {
      result.quiet += 1;
    } else result.notStarted += 1;
  }

  return result;
}

/** "4 active · 2 gone quiet · 1 not started", nonzero parts only. */
export function trialsSubText(trials: TrialsEnding): string {
  if (trials.total === 0) return "None in the next 7 days";
  const parts: string[] = [];
  if (trials.active > 0) parts.push(`${trials.active} active`);
  if (trials.quiet > 0) parts.push(`${trials.quiet} gone quiet`);
  if (trials.notStarted > 0) parts.push(`${trials.notStarted} not started`);
  return parts.join(" · ");
}

// ---------- the sentence ----------

/**
 * "3 new sign-ups and 1 new subscription since yesterday." True at zero and
 * at one: "No new sign-ups or subscriptions since yesterday."
 */
export function headlineAnswer(signups: number, subscriptions: number): string {
  if (signups === 0 && subscriptions === 0) {
    return "No new sign-ups or subscriptions since yesterday.";
  }
  const first = countPhrase(signups, "new sign-up", "new sign-ups", "No new sign-ups");
  const second = countPhrase(
    subscriptions,
    "new subscription",
    "new subscriptions",
    "no new subscriptions",
  );
  return `${first} and ${second} since yesterday.`;
}

/**
 * "5 customers need you." from the attention list. Null while it loads or
 * after a failed read: the sentence then says nothing rather than "nobody",
 * and Needs You carries the failure.
 */
export function headlineSecondary(needYou: number | null): string | null {
  if (needYou === null) return null;
  if (needYou === 0) return "Nobody needs you today.";
  return `${countPhrase(needYou, "customer needs", "customers need")} you.`;
}

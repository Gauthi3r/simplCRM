/**
 * Product activity: customers by days since they last did anything in the
 * product. A distribution over a date each account carries as a fact about
 * itself, derived from the customer list like everything on Growth.
 *
 * Pure: takes `asOf` as an argument and reads no clock.
 */

import type { CustomerListItem } from "@/lib/types";

const DAY_MS = 86_400_000;

function instantMs(iso: string, field: string): number {
  const millis = Date.parse(iso);
  if (!Number.isFinite(millis)) {
    throw new Error(`${field} must be a valid ISO instant`);
  }
  return millis;
}

function millisOrNull(iso: string | null): number | null {
  if (iso === null) {
    return null;
  }
  const millis = Date.parse(iso);
  return Number.isNaN(millis) ? null : millis;
}

// ---------- activity recency ----------

export type RecencyKey =
  | "today"
  | "week"
  | "fortnight"
  | "month"
  | "older"
  | "never";

export type RecencyBucket = {
  key: RecencyKey;
  /** Axis tick, short enough for six across a phone. */
  label: string;
  /** Tooltip title, in words. */
  title: string;
  count: number;
};

export const RECENCY_ORDER = [
  "today",
  "week",
  "fortnight",
  "month",
  "older",
  "never",
] as const satisfies readonly RecencyKey[];

const RECENCY_LABELS: Record<RecencyKey, { label: string; title: string }> = {
  today: { label: "Today", title: "Active in the last day" },
  week: { label: "1-7", title: "Last active 1 to 7 days ago" },
  fortnight: { label: "8-14", title: "Last active 8 to 14 days ago" },
  month: { label: "15-30", title: "Last active 15 to 30 days ago" },
  older: { label: "30+", title: "Last active over 30 days ago" },
  never: { label: "Never", title: "Never active" },
};

/**
 * Whole days since the newest activity, rounded down, and clamped at zero so a
 * write stamped a moment ahead of `asOf` counts as today rather than wrapping.
 */
function recencyKeyFor(lastActivityMs: number | null, asOfMs: number): RecencyKey {
  if (lastActivityMs === null) {
    return "never";
  }

  const days = Math.floor(Math.max(0, asOfMs - lastActivityMs) / DAY_MS);

  if (days < 1) return "today";
  if (days <= 7) return "week";
  if (days <= 14) return "fortnight";
  if (days <= 30) return "month";
  return "older";
}

/**
 * Every customer, by days since their last activity.
 *
 * The buckets are day counts, deliberately not health words. Health is a
 * server verdict fixed at the account's last projection; these are arithmetic
 * on a timestamp against `asOf`, and labelling them "quiet" or "dormant" would
 * let the two disagree on the same screen.
 */
export function activityRecency(
  customers: readonly CustomerListItem[],
  asOf: string,
): RecencyBucket[] {
  const asOfMs = instantMs(asOf, "asOf");

  const counts: Record<RecencyKey, number> = {
    today: 0,
    week: 0,
    fortnight: 0,
    month: 0,
    older: 0,
    never: 0,
  };

  for (const customer of customers) {
    counts[recencyKeyFor(millisOrNull(customer.lastActivityAt), asOfMs)] += 1;
  }

  return RECENCY_ORDER.map((key) => ({
    key,
    label: RECENCY_LABELS[key].label,
    title: RECENCY_LABELS[key].title,
    count: counts[key],
  }));
}

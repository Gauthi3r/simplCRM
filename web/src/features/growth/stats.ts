/**
 * Counts derived from the customer list.
 *
 * Pure, and separate from the screen, because this is the part worth testing:
 * a miscounted "paying" is not a visual bug, it is a number the operator would
 * act on. The screen only renders what this returns.
 *
 * Everything is counted from the same list the Customers screen shows, so the
 * two can never disagree. There is no second query and no server aggregate to
 * drift out of step, and no date arithmetic here at all: `asOf` belongs to the
 * response, and "recent" is the server's judgement, not the browser's.
 */

import type {
  CommercialState,
  CustomerListItem,
  DailyStatsDay,
  ProductHealth,
} from "@/lib/types";

/** Every state, in the order a person would read them. */
export const COMMERCIAL_ORDER = [
  "signup",
  "trial",
  "paying",
  "grace_period",
  "lapsed",
] as const satisfies readonly CommercialState[];

export const HEALTH_ORDER = [
  "active",
  "quiet",
  "dormant",
  "never_active",
] as const satisfies readonly ProductHealth[];

export type CustomerStats = {
  /** Every account on the list. */
  accounts: number;
  commercial: Record<CommercialState, number>;
  /** `null` health means activity is not tracked for that account, counted separately. */
  health: Record<ProductHealth, number>;
  healthUnknown: number;
};

function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
}

export function summarize(customers: readonly CustomerListItem[]): CustomerStats {
  const stats: CustomerStats = {
    accounts: 0,
    commercial: zeroed(COMMERCIAL_ORDER),
    health: zeroed(HEALTH_ORDER),
    healthUnknown: 0,
  };

  for (const customer of customers) {
    stats.accounts += 1;
    stats.commercial[customer.commercialState] += 1;

    if (customer.productHealth === null) {
      stats.healthUnknown += 1;
    } else {
      stats.health[customer.productHealth] += 1;
    }
  }

  return stats;
}

export type SourceRow = {
  /** The configured source field's value, or "Unknown" for accounts with none. */
  source: string;
  signups: number;
  /** Started a trial, or paid without one. */
  trials: number;
  /** Did anything in the product at all. */
  active: number;
  paying: number;
};

/**
 * Whether the account ever started a trial. A subscription date is the same
 * evidence: a customer who paid straight away has moved past the trial step,
 * and without this the best outcomes would drop out of the Trials column the
 * moment they paid.
 */
function startedTrial(customer: CustomerListItem): boolean {
  return customer.trialStartedAt !== null || customer.subscriptionActivatedAt !== null;
}

/**
 * Sign-ups by where they came from (the optional `source` profile field), with
 * the three numbers that say whether a channel works beside each: how many
 * started a trial, how many used the product and how many pay.
 *
 * Rows sort by sign-ups, most first, then by name, so the biggest channel
 * reads first.
 */
export function signupSources(customers: readonly CustomerListItem[]): SourceRow[] {
  const bySource = new Map<string, SourceRow>();
  for (const customer of customers) {
    const source = customer.source ?? "Unknown";
    const row = bySource.get(source) ?? { source, signups: 0, trials: 0, active: 0, paying: 0 };
    row.signups += 1;
    if (startedTrial(customer)) {
      row.trials += 1;
    }
    if (customer.firstActivityAt !== null) {
      row.active += 1;
    }
    if (customer.commercialState === "paying" || customer.commercialState === "grace_period") {
      row.paying += 1;
    }
    bySource.set(source, row);
  }
  return [...bySource.values()].toSorted((a, b) => {
    if (a.signups !== b.signups) {
      return b.signups - a.signups;
    }
    return a.source < b.source ? -1 : a.source > b.source ? 1 : 0;
  });
}

/**
 * A share of the total, as a whole percentage.
 *
 * Zero total returns zero rather than `NaN`, which would otherwise reach the
 * screen as "NaN%" on an empty CRM.
 */
/**
 * The "Active" total: customers active now, or "Not tracked" when the CRM
 * has no activity source. The daily record says so explicitly (a null
 * `activeAccounts`); before the first record, a list where every customer's
 * health is unknown says the same. Never a zero for "not tracked".
 */
export function activeTotal(
  stats: CustomerStats,
  latestDay: Pick<DailyStatsDay, "activeAccounts"> | null,
): number | "Not tracked" {
  if (latestDay !== null && latestDay.activeAccounts === null) {
    return "Not tracked";
  }
  if (stats.accounts > 0 && stats.healthUnknown === stats.accounts) {
    return "Not tracked";
  }
  return stats.health.active;
}

export function shareOf(count: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((count / total) * 100);
}

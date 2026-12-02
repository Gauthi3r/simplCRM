/**
 * Monthly recurring revenue: what Stripe will bill per month across the live
 * subscriptions, stored at `crmStats/revenue` for the web app's Home and
 * Growth screens.
 *
 * **The definition.** Every subscription in status `active` or `past_due`
 * counts: the sum of each item's unit amount times its quantity, brought to a
 * month when the price is not monthly, less the discounts that are still
 * running (`forever`, or `repeating` whose end is still ahead). A `once`
 * coupon is ignored: next month bills in full. `trialing`, `canceled`,
 * `incomplete`, `incomplete_expired`, `unpaid` and `paused` are left out.
 * Minor units in the configured currency (`config.currency`): a subscription
 * in another currency is counted apart and named, never converted.
 *
 * **Where it is computed.** Server-side only, by `crmDailyRefresh` (which
 * also stores the figure on that day's `crmDailyStats` record) and, when the
 * Stripe webhook is deployed, after a subscription event. In the webhook it
 * is strictly best-effort (`runBestEffort`): bounded in time and never
 * thrown. `crmPortalApi` never holds the Stripe key; it reads the stored
 * document (`revenueStatus` operation).
 *
 * Counts and amounts only. No customer id, name or address is stored, so
 * there is nothing to erase with an account.
 *
 * The calculation (`computeMonthlyRevenue`) is pure; the Stripe reading is
 * behind `RevenueRefreshPorts` so the time bound and the write rule are
 * testable without Stripe.
 */

import { clearTimeout, setTimeout } from "node:timers";

import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";

export const CRM_STATS_COLLECTION = "crmStats";
export const CRM_REVENUE_DOC = "revenue";

const COUNTED_STATUSES = new Set(["active", "past_due"]);

export type RevenueInterval = "day" | "week" | "month" | "year";

/** A coupon as the calculation needs it; `null` when it could not be read. */
export type RevenueDiscount = {
  duration: "forever" | "once" | "repeating";
  percentOff: number | null;
  /** Minor units, in `currency`. */
  amountOff: number | null;
  currency: string | null;
  /** Unix seconds when the discount stops applying; null when it does not end. */
  end: number | null;
} | null;

export type RevenueItem = {
  quantity: number;
  /** Minor units per unit and billing period; null for a price with no flat unit amount. */
  unitAmount: number | null;
  interval: RevenueInterval | null;
  intervalCount: number;
  /** Metered usage cannot be known in advance. */
  metered: boolean;
  discounts: RevenueDiscount[];
};

export type RevenueSubscription = {
  status: string;
  currency: string;
  items: RevenueItem[];
  discounts: RevenueDiscount[];
};

export type MonthlyRevenue = {
  /** Minor units of `currency` a month, rounded to the nearest unit. */
  mrrAmount: number;
  /** The configured currency, lower case. */
  currency: string;
  /** Subscriptions in that currency counted. */
  subscriptions: number;
  /** Of those, how many are `past_due` (the payment grace period). */
  pastDueSubscriptions: number;
  /** Live subscriptions in another currency, left out of the amount. */
  otherCurrencies: Array<{ currency: string; subscriptions: number }>;
  /** Discounts whose coupon could not be read: the amount may be high by them. */
  unreadableDiscounts: number;
  /** Items with no flat unit amount (metered or tiered), left out of the amount. */
  unpricedItems: number;
};

const MONTHS_PER: Record<RevenueInterval, number> = {
  // A day and a week brought to an average month (365 / 12 and 52 / 12).
  day: 12 / 365,
  week: 12 / 52,
  month: 1,
  year: 12,
};

/** How many months one billing period lasts. */
function monthsPerPeriod(interval: RevenueInterval, count: number): number {
  return MONTHS_PER[interval] * Math.max(1, count);
}

function isRunning(discount: NonNullable<RevenueDiscount>, nowSeconds: number): boolean {
  if (discount.duration === "once") return false;
  if (discount.end !== null && discount.end <= nowSeconds) return false;
  return discount.duration === "forever" || discount.duration === "repeating";
}

/**
 * Apply the running discounts to a monthly amount, in order. An `amount_off`
 * is per invoice, so it is brought to a month with the same period.
 */
function applyDiscounts(
  monthly: number,
  discounts: readonly RevenueDiscount[],
  periodMonths: number,
  currency: string,
  nowSeconds: number,
  tally: { unreadable: number },
): number {
  let amount = monthly;
  for (const discount of discounts) {
    if (discount === null) {
      tally.unreadable += 1;
      continue;
    }
    if (!isRunning(discount, nowSeconds)) continue;
    if (discount.percentOff !== null && discount.percentOff > 0) {
      amount *= 1 - Math.min(100, discount.percentOff) / 100;
    } else if (discount.amountOff !== null && discount.amountOff > 0) {
      if (discount.currency !== null && discount.currency.toLowerCase() !== currency) {
        tally.unreadable += 1;
        continue;
      }
      amount -= discount.amountOff / periodMonths;
    }
    amount = Math.max(0, amount);
  }
  return amount;
}

/** The figure for a set of subscriptions at `now`. Pure. */
export function computeMonthlyRevenue(
  subscriptions: readonly RevenueSubscription[],
  now: Date,
  revenueCurrency: string,
): MonthlyRevenue {
  const target = revenueCurrency.toLowerCase();
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const tally = { unreadable: 0 };
  const others = new Map<string, number>();
  let total = 0;
  let counted = 0;
  let pastDue = 0;
  let unpriced = 0;

  for (const subscription of subscriptions) {
    if (!COUNTED_STATUSES.has(subscription.status)) continue;
    const currency = subscription.currency.toLowerCase();
    if (currency !== target) {
      others.set(currency, (others.get(currency) ?? 0) + 1);
      continue;
    }
    counted += 1;
    if (subscription.status === "past_due") pastDue += 1;

    let subtotal = 0;
    let periodMonths: number | null = null;
    for (const item of subscription.items) {
      if (item.metered || item.unitAmount === null || item.interval === null) {
        unpriced += 1;
        continue;
      }
      const quantity = Math.max(0, item.quantity);
      const months = monthsPerPeriod(item.interval, item.intervalCount);
      periodMonths ??= months;
      const monthly = (item.unitAmount * quantity) / months;
      subtotal += applyDiscounts(monthly, item.discounts, months, currency, nowSeconds, tally);
    }
    total += applyDiscounts(subtotal, subscription.discounts, periodMonths ?? 1, currency, nowSeconds, tally);
  }

  return {
    mrrAmount: Math.round(total),
    currency: target,
    subscriptions: counted,
    pastDueSubscriptions: pastDue,
    otherCurrencies: [...others.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, count]) => ({ currency: code, subscriptions: count })),
    unreadableDiscounts: tally.unreadable,
    unpricedItems: unpriced,
  };
}

// ---------- the stored document and the portal's read ----------

export type RevenueSource = "daily" | "webhook";

/** `crmStats/revenue` as the wire carries it. */
export type CrmRevenueView = MonthlyRevenue & {
  computedAt: string;
  source: RevenueSource;
};

export type CrmRevenueStatusView = {
  asOf: string;
  /** Null until the first computation after deploy. */
  revenue: CrmRevenueView | null;
};

export type CrmRevenueStore = {
  revenueStatus(now: Date): Promise<CrmRevenueStatusView>;
};

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/** A stored document as the wire carries it, or null when it is not one this code wrote. Pure. */
export function readRevenueDoc(data: Record<string, unknown> | undefined): CrmRevenueView | null {
  if (
    data === undefined ||
    !(data.computedAt instanceof Timestamp) ||
    typeof data.mrrAmount !== "number" ||
    typeof data.currency !== "string"
  ) {
    return null;
  }
  const others = Array.isArray(data.otherCurrencies) ? data.otherCurrencies : [];
  return {
    mrrAmount: count(data.mrrAmount),
    currency: data.currency,
    subscriptions: count(data.subscriptions),
    pastDueSubscriptions: count(data.pastDueSubscriptions),
    otherCurrencies: others.flatMap((entry) =>
      typeof entry === "object" && entry !== null && typeof (entry as { currency?: unknown }).currency === "string"
        ? [
            {
              currency: (entry as { currency: string }).currency,
              subscriptions: count((entry as { subscriptions?: unknown }).subscriptions),
            },
          ]
        : [],
    ),
    unreadableDiscounts: count(data.unreadableDiscounts),
    unpricedItems: count(data.unpricedItems),
    computedAt: data.computedAt.toDate().toISOString(),
    source: data.source === "webhook" ? "webhook" : "daily",
  };
}

export function createRevenueStore(ports: {
  readRevenueDoc(): Promise<Record<string, unknown> | undefined>;
}): CrmRevenueStore {
  return {
    async revenueStatus(now) {
      return { asOf: now.toISOString(), revenue: readRevenueDoc(await ports.readRevenueDoc()) };
    },
  };
}

// ---------- computing and storing it ----------

/** What a refresh needs from Stripe and Firestore. */
export type RevenueRefreshPorts = {
  /**
   * Every subscription in a counted status, already shaped. Must give up
   * (throw) once `deadline` (epoch ms) has passed.
   */
  listLiveSubscriptions(deadline: number): Promise<RevenueSubscription[]>;
  /**
   * Store the figure unless the stored one was computed after `startedAt`,
   * so a slow refresh never overwrites a newer one. Resolves true when
   * written.
   */
  writeIfNewer(revenue: MonthlyRevenue, startedAt: Date, source: RevenueSource): Promise<boolean>;
  clock(): number;
};

export type RevenueRefreshOutcome =
  | { written: true; revenue: MonthlyRevenue }
  | { written: false; revenue: MonthlyRevenue | null; reason: "newer_stored" | "deadline" };

/**
 * List, compute, store. Throws on a Stripe or Firestore failure; the caller
 * decides how much that matters (`runBestEffort` in the webhook).
 */
export async function refreshCrmRevenue(
  ports: RevenueRefreshPorts,
  options: { budgetMs: number; source: RevenueSource; currency: string },
): Promise<RevenueRefreshOutcome> {
  const started = ports.clock();
  const deadline = started + options.budgetMs;
  const subscriptions = await ports.listLiveSubscriptions(deadline);
  const revenue = computeMonthlyRevenue(subscriptions, new Date(started), options.currency);
  if (ports.clock() >= deadline) {
    return { written: false, revenue, reason: "deadline" };
  }
  const written = await ports.writeIfNewer(revenue, new Date(started), options.source);
  return written ? { written: true, revenue } : { written: false, revenue, reason: "newer_stored" };
}

/**
 * Run `work` for at most `budgetMs` and never throw, whatever it does: a
 * synchronous throw, a rejection and a hang all resolve to an outcome. Used
 * by the webhook, whose response and retries must not depend on the revenue
 * figure in any way.
 */
export async function runBestEffort<T>(
  work: () => Promise<T>,
  budgetMs: number,
): Promise<{ status: "done"; value: T } | { status: "failed"; error: unknown } | { status: "timeout" }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const running = Promise.resolve()
      .then(work)
      .then(
        (value) => ({ status: "done" as const, value }),
        (error: unknown) => ({ status: "failed" as const, error }),
      );
    const timeout = new Promise<{ status: "timeout" }>((resolve) => {
      timer = setTimeout(() => resolve({ status: "timeout" }), budgetMs);
    });
    return await Promise.race([running, timeout]);
  } catch (error) {
    return { status: "failed", error };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// ---------- the Stripe adapter ----------

/** The slice of the Stripe client the refresh reads. Structural, so tests can fake it. */
export type RevenueStripeClient = {
  subscriptions: {
    list(
      params: { status: string; limit: number; starting_after?: string; expand: string[] },
      options: { timeout: number; maxNetworkRetries: number },
    ): Promise<{ data: unknown[]; has_more: boolean }>;
  };
  coupons: {
    retrieve(id: string, params: undefined, options: { timeout: number; maxNetworkRetries: number }): Promise<unknown>;
  };
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function shapeCoupon(coupon: unknown, end: number | null): RevenueDiscount {
  const c = record(coupon);
  if (c.duration !== "forever" && c.duration !== "once" && c.duration !== "repeating") return null;
  return {
    duration: c.duration,
    percentOff: numberOrNull(c.percent_off),
    amountOff: numberOrNull(c.amount_off),
    currency: typeof c.currency === "string" ? c.currency : null,
    end,
  };
}

const INTERVALS = new Set<RevenueInterval>(["day", "week", "month", "year"]);

/**
 * Shape one Stripe subscription. Coupons that arrived as ids are resolved
 * with `coupon`, which returns null when one cannot be read.
 */
export async function shapeStripeSubscription(
  raw: unknown,
  coupon: (id: string) => Promise<unknown>,
): Promise<RevenueSubscription> {
  const sub = record(raw);
  const shapeDiscounts = async (list: unknown): Promise<RevenueDiscount[]> => {
    if (!Array.isArray(list)) return [];
    const shaped: RevenueDiscount[] = [];
    for (const entry of list) {
      // An unexpanded discount is an id: nothing about it can be read.
      if (typeof entry !== "object" || entry === null) {
        shaped.push(null);
        continue;
      }
      const discount = record(entry);
      const end = numberOrNull(discount.end);
      const source = record(discount.source);
      // Older API versions carry `coupon` on the discount itself.
      const ref = source.coupon ?? discount.coupon;
      if (typeof ref === "string") {
        shaped.push(shapeCoupon(await coupon(ref), end));
      } else {
        shaped.push(shapeCoupon(ref, end));
      }
    }
    return shaped;
  };

  const items: RevenueItem[] = [];
  for (const rawItem of Array.isArray(record(sub.items).data) ? (record(sub.items).data as unknown[]) : []) {
    const item = record(rawItem);
    const price = record(item.price);
    const recurring = record(price.recurring);
    const decimal = price.unit_amount_decimal;
    const unitAmount =
      numberOrNull(price.unit_amount) ??
      (decimal !== null && decimal !== undefined && Number.isFinite(Number(String(decimal)))
        ? Number(String(decimal))
        : null);
    const interval = INTERVALS.has(recurring.interval as RevenueInterval)
      ? (recurring.interval as RevenueInterval)
      : null;
    items.push({
      quantity: numberOrNull(item.quantity) ?? 1,
      unitAmount: price.billing_scheme === "tiered" ? null : unitAmount,
      interval,
      intervalCount: numberOrNull(recurring.interval_count) ?? 1,
      metered: recurring.usage_type === "metered",
      discounts: await shapeDiscounts(item.discounts),
    });
  }

  return {
    status: typeof sub.status === "string" ? sub.status : "unknown",
    currency: typeof sub.currency === "string" ? sub.currency : "",
    items,
    discounts: await shapeDiscounts(sub.discounts),
  };
}

/** Stripe's largest page. */
const PAGE = 100;

export function createStripeRevenuePorts(
  stripe: RevenueStripeClient,
  firestore: () => Firestore = getFirestore,
  clock: () => number = Date.now,
): RevenueRefreshPorts {
  const remaining = (deadline: number) => {
    const left = deadline - clock();
    if (left <= 0) throw new Error("revenue: deadline passed");
    return { timeout: left, maxNetworkRetries: 0 };
  };

  return {
    clock,
    async listLiveSubscriptions(deadline) {
      const coupons = new Map<string, Promise<unknown>>();
      const coupon = (id: string) => {
        let pending = coupons.get(id);
        if (pending === undefined) {
          pending = stripe.coupons.retrieve(id, undefined, remaining(deadline)).catch(() => null);
          coupons.set(id, pending);
        }
        return pending;
      };

      const shaped: RevenueSubscription[] = [];
      for (const status of COUNTED_STATUSES) {
        let startingAfter: string | undefined;
        for (;;) {
          const page = await stripe.subscriptions.list(
            {
              status,
              limit: PAGE,
              ...(startingAfter ? { starting_after: startingAfter } : {}),
              expand: ["data.discounts", "data.items.data.discounts"],
            },
            remaining(deadline),
          );
          for (const raw of page.data) {
            shaped.push(await shapeStripeSubscription(raw, coupon));
          }
          const last = page.data.at(-1);
          const lastId = typeof record(last).id === "string" ? (record(last).id as string) : undefined;
          if (!page.has_more || lastId === undefined) break;
          startingAfter = lastId;
        }
      }
      return shaped;
    },
    async writeIfNewer(revenue, startedAt, source) {
      const db = firestore();
      const ref = db.collection(CRM_STATS_COLLECTION).doc(CRM_REVENUE_DOC);
      return db.runTransaction(async (transaction) => {
        const current = await transaction.get(ref);
        const stored = current.get("computedAt");
        if (stored instanceof Timestamp && stored.toMillis() > startedAt.getTime()) {
          return false;
        }
        transaction.set(ref, { ...revenue, computedAt: Timestamp.fromDate(startedAt), source });
        return true;
      });
    },
  };
}

export function createProductionRevenueStore(): CrmRevenueStore {
  return createRevenueStore({
    async readRevenueDoc() {
      const snapshot = await getFirestore().collection(CRM_STATS_COLLECTION).doc(CRM_REVENUE_DOC).get();
      return snapshot.exists ? snapshot.data() : undefined;
    },
  });
}

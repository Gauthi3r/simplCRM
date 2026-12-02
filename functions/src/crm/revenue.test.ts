/**
 * Monthly recurring revenue (`./revenue`): the definition, case by case, and
 * the two properties the webhook relies on: the refresh never throws out of
 * `runBestEffort` and never outlives its time bound, and a slow refresh never
 * overwrites a newer stored figure.
 *
 *   cd functions && npm run build && node --test lib/crm/revenue.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setTimeout } from "node:timers";

import { Timestamp } from "firebase-admin/firestore";

import {
  computeMonthlyRevenue,
  createRevenueStore,
  createStripeRevenuePorts,
  readRevenueDoc,
  refreshCrmRevenue,
  runBestEffort,
  shapeStripeSubscription,
  type MonthlyRevenue,
  type RevenueDiscount,
  type RevenueItem,
  type RevenueStripeClient,
  type RevenueSubscription,
} from "./revenue";

const NOW = new Date("2026-11-11T04:30:00.000Z");
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);
const DAY = 86_400;

function item(fields: Partial<RevenueItem> = {}): RevenueItem {
  return {
    quantity: 1,
    unitAmount: 1900,
    interval: "month",
    intervalCount: 1,
    metered: false,
    discounts: [],
    ...fields,
  };
}

function sub(fields: Partial<RevenueSubscription> = {}): RevenueSubscription {
  return { status: "active", currency: "usd", items: [item()], discounts: [], ...fields };
}

function coupon(fields: Partial<NonNullable<RevenueDiscount>>): RevenueDiscount {
  return { duration: "forever", percentOff: null, amountOff: null, currency: null, end: null, ...fields };
}

describe("computeMonthlyRevenue", () => {
  it("is zero with nothing live", () => {
    assert.deepEqual(computeMonthlyRevenue([], NOW, "usd"), {
      mrrAmount: 0,
      currency: "usd",
      subscriptions: 0,
      pastDueSubscriptions: 0,
      otherCurrencies: [],
      unreadableDiscounts: 0,
      unpricedItems: 0,
    });
  });

  it("sums unit amount times quantity", () => {
    const revenue = computeMonthlyRevenue([sub(), sub({ items: [item({ quantity: 3 })] })], NOW, "usd");
    assert.equal(revenue.mrrAmount, 1900 * 4);
    assert.equal(revenue.subscriptions, 2);
  });

  it("counts active and past_due, and only those", () => {
    const statuses = ["active", "past_due", "trialing", "canceled", "incomplete", "incomplete_expired", "unpaid", "paused"];
    const revenue = computeMonthlyRevenue(statuses.map((status) => sub({ status })), NOW, "usd");
    assert.equal(revenue.mrrAmount, 3800);
    assert.equal(revenue.subscriptions, 2);
    assert.equal(revenue.pastDueSubscriptions, 1);
  });

  it("brings a yearly, a quarterly and a weekly price to a month", () => {
    assert.equal(computeMonthlyRevenue([sub({ items: [item({ unitAmount: 19_000, interval: "year" })] })], NOW, "usd").mrrAmount, 1583);
    assert.equal(
      computeMonthlyRevenue([sub({ items: [item({ unitAmount: 5700, interval: "month", intervalCount: 3 })] })], NOW, "usd").mrrAmount,
      1900,
    );
    assert.equal(computeMonthlyRevenue([sub({ items: [item({ unitAmount: 500, interval: "week" })] })], NOW, "usd").mrrAmount, 2167);
  });

  it("takes off a forever percentage and a repeating discount still running", () => {
    const revenue = computeMonthlyRevenue(
      [
        sub({ items: [item({ quantity: 2 })], discounts: [coupon({ percentOff: 50 })] }),
        sub({ discounts: [coupon({ duration: "repeating", amountOff: 500, currency: "usd", end: NOW_SECONDS + 30 * DAY })] }),
      ],
      NOW,
      "usd",
    );
    assert.equal(revenue.mrrAmount, 1900 + 1400);
  });

  it("ignores a once coupon and a repeating one that has ended", () => {
    const revenue = computeMonthlyRevenue(
      [
        sub({ discounts: [coupon({ duration: "once", percentOff: 50 })] }),
        sub({ discounts: [coupon({ duration: "repeating", percentOff: 50, end: NOW_SECONDS - DAY })] }),
      ],
      NOW,
      "usd",
    );
    assert.equal(revenue.mrrAmount, 3800);
  });

  it("applies an item's discount before the subscription's, and never goes below zero", () => {
    const revenue = computeMonthlyRevenue(
      [
        sub({
          items: [item({ quantity: 2, discounts: [coupon({ amountOff: 800, currency: "usd" })] })],
          discounts: [coupon({ percentOff: 50 })],
        }),
        sub({ discounts: [coupon({ amountOff: 5000, currency: "usd" })] }),
      ],
      NOW,
      "usd",
    );
    assert.equal(revenue.mrrAmount, (3800 - 800) / 2);
  });

  it("sums the configured currency only and names the other currencies it left out", () => {
    const revenue = computeMonthlyRevenue(
      [sub(), sub({ currency: "eur" }), sub({ currency: "EUR" }), sub({ currency: "jpy" })],
      NOW,
      "usd",
    );
    assert.equal(revenue.mrrAmount, 1900);
    assert.equal(revenue.subscriptions, 1);
    assert.deepEqual(revenue.otherCurrencies, [
      { currency: "eur", subscriptions: 2 },
      { currency: "jpy", subscriptions: 1 },
    ]);
  });

  it("sums whichever currency it is given, in lower case", () => {
    const revenue = computeMonthlyRevenue([sub(), sub({ currency: "eur" })], NOW, "EUR");
    assert.equal(revenue.currency, "eur");
    assert.equal(revenue.mrrAmount, 1900);
  });

  it("counts what it could not price or read instead of guessing", () => {
    const revenue = computeMonthlyRevenue(
      [
        sub({ items: [item(), item({ metered: true }), item({ unitAmount: null })], discounts: [null] }),
        sub({ discounts: [coupon({ amountOff: 500, currency: "eur" })] }),
      ],
      NOW,
      "usd",
    );
    assert.equal(revenue.mrrAmount, 3800);
    assert.equal(revenue.unpricedItems, 2);
    assert.equal(revenue.unreadableDiscounts, 2);
  });
});

describe("shapeStripeSubscription", () => {
  it("reads Stripe's shape, and resolves a coupon id", async () => {
    const asked: string[] = [];
    const shaped = await shapeStripeSubscription(
      {
        id: "sub_1",
        status: "active",
        currency: "usd",
        metadata: { firebaseUid: "u1" },
        items: {
          data: [
            {
              quantity: 2,
              price: { unit_amount: 1900, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } },
              discounts: [],
            },
          ],
        },
        discounts: [
          { end: null, source: { type: "coupon", coupon: "coupon_forever_10" } },
          { end: NOW_SECONDS + DAY, source: { type: "coupon", coupon: { duration: "repeating", percent_off: 20 } } },
          "di_unexpanded",
        ],
      },
      async (id) => {
        asked.push(id);
        return { duration: "forever", percent_off: 10, amount_off: null, currency: null };
      },
    );
    assert.deepEqual(asked, ["coupon_forever_10"]);
    assert.deepEqual(shaped.items, [
      { quantity: 2, unitAmount: 1900, interval: "month", intervalCount: 1, metered: false, discounts: [] },
    ]);
    assert.deepEqual(shaped.discounts, [
      { duration: "forever", percentOff: 10, amountOff: null, currency: null, end: null },
      { duration: "repeating", percentOff: 20, amountOff: null, currency: null, end: NOW_SECONDS + DAY },
      null,
    ]);
  });

  it("reads an unreadable coupon as unknown, and a tiered price as unpriced", async () => {
    const shaped = await shapeStripeSubscription(
      {
        status: "active",
        currency: "usd",
        items: { data: [{ quantity: 1, price: { billing_scheme: "tiered", unit_amount: null, recurring: { interval: "month" } } }] },
        discounts: [{ end: null, source: { coupon: "gone" } }],
      },
      async () => null,
    );
    assert.equal(shaped.items[0].unitAmount, null);
    assert.deepEqual(shaped.discounts, [null]);
  });
});

function fakeStripe(pages: Record<string, unknown[][]>, delayMs = 0): RevenueStripeClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    subscriptions: {
      async list(params) {
        calls.push(`${params.status}:${params.starting_after ?? ""}`);
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        const all = pages[params.status] ?? [[]];
        const index = params.starting_after ? Number(params.starting_after.split("_").at(-1)) : 0;
        return { data: all[index] ?? [], has_more: index + 1 < all.length };
      },
    },
    coupons: {
      async retrieve() {
        return null;
      },
    },
  };
}

function rawSub(id: string, quantity = 1) {
  return {
    id,
    status: "active",
    currency: "usd",
    items: { data: [{ quantity, price: { unit_amount: 1900, recurring: { interval: "month", interval_count: 1 } } }] },
    discounts: [],
  };
}

describe("the Stripe ports", () => {
  it("reads every page of both counted statuses", async () => {
    const stripe = fakeStripe({
      active: [[rawSub("sub_p_0"), rawSub("sub_p_1")], [rawSub("sub_x_1", 2)]],
      past_due: [[rawSub("sub_d_0")]],
    });
    const ports = createStripeRevenuePorts(stripe, () => {
      throw new Error("no Firestore in this test");
    });
    const subs = await ports.listLiveSubscriptions(Date.now() + 10_000);
    assert.equal(subs.length, 4);
    assert.deepEqual(stripe.calls, ["active:", "active:sub_p_1", "past_due:"]);
  });

  it("gives up once the deadline has passed", async () => {
    const stripe = fakeStripe({ active: [[rawSub("a_0")], [rawSub("a_1")]] });
    let now = 1_000;
    const ports = createStripeRevenuePorts(stripe, undefined, () => now);
    const listing = ports.listLiveSubscriptions(1_500);
    now = 2_000;
    await assert.rejects(listing, /deadline/);
  });
});

describe("refreshCrmRevenue", () => {
  const revenueOf = (subs: RevenueSubscription[]) => computeMonthlyRevenue(subs, NOW, "usd");

  it("lists, computes and stores, stamped with when it started", async () => {
    const writes: Array<{ revenue: MonthlyRevenue; startedAt: Date; source: string }> = [];
    const outcome = await refreshCrmRevenue(
      {
        clock: () => NOW.getTime(),
        listLiveSubscriptions: async () => [sub({ items: [item({ quantity: 41 })] })],
        writeIfNewer: async (revenue, startedAt, source) => {
          writes.push({ revenue, startedAt, source });
          return true;
        },
      },
      { budgetMs: 3000, source: "webhook", currency: "usd" },
    );
    assert.equal(outcome.written, true);
    assert.equal(writes[0].revenue.mrrAmount, 77_900);
    assert.equal(writes[0].startedAt.toISOString(), NOW.toISOString());
    assert.equal(writes[0].source, "webhook");
  });

  it("writes nothing once its time is up, and reports a newer stored figure", async () => {
    let clock = 0;
    let wrote = false;
    const late = await refreshCrmRevenue(
      {
        clock: () => clock,
        listLiveSubscriptions: async () => {
          clock = 5_000;
          return [sub()];
        },
        writeIfNewer: async () => {
          wrote = true;
          return true;
        },
      },
      { budgetMs: 3000, source: "webhook", currency: "usd" },
    );
    assert.deepEqual(late, { written: false, revenue: revenueOf([sub()]), reason: "deadline" });
    assert.equal(wrote, false);

    const older = await refreshCrmRevenue(
      { clock: () => 0, listLiveSubscriptions: async () => [], writeIfNewer: async () => false },
      { budgetMs: 3000, source: "daily", currency: "usd" },
    );
    assert.equal(older.written, false);
  });
});

describe("runBestEffort", () => {
  it("never throws: a synchronous throw, a rejection and a hang all resolve", async () => {
    assert.equal(
      (
        await runBestEffort(() => {
          throw new Error("sync");
        }, 50)
      ).status,
      "failed",
    );
    assert.equal((await runBestEffort(async () => Promise.reject(new Error("stripe down")), 50)).status, "failed");

    const started = Date.now();
    const hung = await runBestEffort(() => new Promise<never>(() => {}), 50);
    assert.equal(hung.status, "timeout");
    assert.ok(Date.now() - started < 1_000);

    assert.deepEqual(await runBestEffort(async () => 7, 50), { status: "done", value: 7 });
  });

  it("returns at its bound even when a slow Stripe list is still running", async () => {
    const stripe = fakeStripe({ active: [[rawSub("a_0")]] }, 500);
    const ports = createStripeRevenuePorts(stripe, () => {
      throw new Error("must not be reached");
    });
    const started = Date.now();
    const outcome = await runBestEffort(() => refreshCrmRevenue(ports, { budgetMs: 2_000, source: "webhook", currency: "usd" }), 60);
    assert.equal(outcome.status, "timeout");
    assert.ok(Date.now() - started < 400);
  });
});

describe("the stored document", () => {
  it("reads what the refresh stored and nothing else", async () => {
    const stored = {
      ...computeMonthlyRevenue([sub({ items: [item({ quantity: 41 })] }), sub({ status: "past_due" })], NOW, "usd"),
      computedAt: Timestamp.fromDate(NOW),
      source: "daily",
    };
    const view = readRevenueDoc(stored);
    assert.equal(view?.mrrAmount, 79_800);
    assert.equal(view?.pastDueSubscriptions, 1);
    assert.equal(view?.computedAt, NOW.toISOString());
    assert.equal(view?.source, "daily");

    assert.equal(readRevenueDoc(undefined), null);
    assert.equal(readRevenueDoc({ mrrAmount: 1, currency: "usd", computedAt: "yesterday" }), null);
    assert.equal(readRevenueDoc({ mrrAmount: 1, currency: 7, computedAt: Timestamp.fromDate(NOW) }), null);
    assert.equal(readRevenueDoc({ mrrAmount: 1, currency: "eur", computedAt: Timestamp.fromDate(NOW) })?.currency, "eur");
  });

  it("answers the portal with the stored figure, or null before the first run", async () => {
    const none = await createRevenueStore({ readRevenueDoc: async () => undefined }).revenueStatus(NOW);
    assert.deepEqual(none, { asOf: NOW.toISOString(), revenue: null });
  });

  it("stores amounts and counts, never anything that names a customer", () => {
    const revenue = computeMonthlyRevenue([sub()], NOW, "usd");
    assert.deepEqual(Object.keys(revenue).sort(), [
      "currency",
      "mrrAmount",
      "otherCurrencies",
      "pastDueSubscriptions",
      "subscriptions",
      "unpricedItems",
      "unreadableDiscounts",
    ]);
  });
});

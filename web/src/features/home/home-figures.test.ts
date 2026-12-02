import { describe, expect, it } from "vitest";

import type { RevenueView } from "@/lib/types";

import {
  dayKeyIn,
  datedCount,
  deltaText,
  headlineAnswer,
  headlineSecondary,
  longDayLabel,
  payingFigure,
  payingSubText,
  revenueCaveat,
  signupCount,
  subscriptionCount,
  trialsEnding,
  trialsSubText,
} from "./home-figures";
import { customer } from "@/test/customer";

const NY = "America/New_York";
// Sunday 23 August 2026, 09:00 in New York (EDT, UTC-4).
const SUMMER = "2026-08-23T13:00:00.000Z";
// Monday 2 November 2026, 09:00 in New York (EST, UTC-5).
const WINTER = "2026-11-02T14:00:00.000Z";

describe("the sentence", () => {
  it("stays true at zero, at one and at many", () => {
    expect(headlineAnswer(0, 0)).toBe("No new sign-ups or subscriptions since yesterday.");
    expect(headlineAnswer(1, 0)).toBe("1 new sign-up and no new subscriptions since yesterday.");
    expect(headlineAnswer(0, 1)).toBe("No new sign-ups and 1 new subscription since yesterday.");
    expect(headlineAnswer(3, 2)).toBe("3 new sign-ups and 2 new subscriptions since yesterday.");
  });

  it("says how many customers need the operator, and nothing when that is unknown", () => {
    expect(headlineSecondary(0)).toBe("Nobody needs you today.");
    expect(headlineSecondary(1)).toBe("1 customer needs you.");
    expect(headlineSecondary(3)).toBe("3 customers need you.");
    expect(headlineSecondary(null)).toBeNull();
  });

  it("dates the page by the day in the CRM's time zone", () => {
    expect(longDayLabel("2026-11-10")).toBe("Tuesday 10 November");
    // 02:30 UTC on 23 August is still the 22nd in New York.
    expect(dayKeyIn("2026-08-23T02:30:00.000Z", NY)).toBe("2026-08-22");
    expect(dayKeyIn("2026-08-23T02:30:00.000Z", "Asia/Tokyo")).toBe("2026-08-23");
    expect(dayKeyIn("not a date", NY)).toBeNull();
    expect(dayKeyIn(null, NY)).toBeNull();
  });
});

describe("7-day counts", () => {
  it("counts the 7 complete days before today, never today so far", () => {
    const count = datedCount(
      [
        "2026-08-23T12:00:00.000Z", // today: not in the period
        "2026-08-22T16:00:00.000Z", // yesterday
        "2026-08-16T04:30:00.000Z", // 16 Aug 00:30: first day of the period
        "2026-08-16T03:59:00.000Z", // 15 Aug 23:59: the period before
        "2026-08-09T16:00:00.000Z", // last day of the period before
        "2026-08-08T16:00:00.000Z", // older than both
        null,
        "garbage",
      ],
      SUMMER,
      NY,
    );

    expect(count.days.map((day) => day.dayKey)).toEqual([
      "2026-08-16",
      "2026-08-17",
      "2026-08-18",
      "2026-08-19",
      "2026-08-20",
      "2026-08-21",
      "2026-08-22",
    ]);
    expect(count.days.at(-1)).toEqual({ dayKey: "2026-08-22", label: "Sat 22 Aug", count: 1 });
    expect(count.days.map((day) => day.count)).toEqual([1, 0, 0, 0, 0, 0, 1]);
    expect(count.total).toBe(2);
    expect(count.previousTotal).toBe(2);
    expect(count.delta).toBe(0);
  });

  it("measures since yesterday from yesterday 00:00 in the zone, not UTC", () => {
    const count = datedCount(
      [
        "2026-08-22T04:30:00.000Z", // 22 Aug 00:30: yesterday
        "2026-08-22T03:59:00.000Z", // 21 Aug 23:59: the day before
        "2026-08-23T12:59:00.000Z", // this morning
        "2026-08-23T13:00:05.000Z", // a moment ahead of asOf: counted as now
      ],
      SUMMER,
      NY,
    );
    expect(count.sinceYesterday).toBe(3);
  });

  it("keeps calendar days across the clocks going back", () => {
    // New York falls back on 1 November 2026; the period for 2 Nov is 26 Oct to 1 Nov.
    const count = datedCount(
      ["2026-10-26T03:30:00.000Z", "2026-10-26T04:30:00.000Z", "2026-11-02T04:30:00.000Z"],
      WINTER,
      NY,
    );
    expect(count.days[0]?.dayKey).toBe("2026-10-26");
    expect(count.days[0]?.count).toBe(1);
    expect(count.previousTotal).toBe(1);
    expect(count.days.at(-1)).toMatchObject({ dayKey: "2026-11-01", count: 1 });
  });

  it("states the delta as a change between two periods", () => {
    expect(deltaText(4)).toBe("+4 on last week");
    expect(deltaText(-2)).toBe("2 fewer than last week");
    expect(deltaText(0)).toBe("Same as last week");
  });

  it("counts sign-ups by creation and subscriptions by first paid activation", () => {
    const customers = [
      customer({ createdAt: "2026-08-20T14:00:00.000Z" }),
      customer({
        createdAt: "2026-08-01T14:00:00.000Z",
        subscriptionActivatedAt: "2026-08-21T14:00:00.000Z",
        commercialState: "paying",
      }),
      // Lapsed since, but the subscription still started that day.
      customer({
        createdAt: "2026-07-01T14:00:00.000Z",
        subscriptionActivatedAt: "2026-08-19T14:00:00.000Z",
        commercialState: "lapsed",
      }),
    ];

    expect(signupCount(customers, SUMMER, NY).total).toBe(1);
    expect(subscriptionCount(customers, SUMMER, NY).total).toBe(2);
  });
});

function revenue(mrrAmount: number, currency = "usd"): RevenueView {
  return {
    mrrAmount,
    currency,
    subscriptions: 3,
    pastDueSubscriptions: 1,
    otherCurrencies: [],
    unreadableDiscounts: 0,
    unpricedItems: 0,
    computedAt: "2026-08-23T04:30:00.000Z",
    source: "daily",
  };
}

describe("paying customers", () => {
  const customers = [
    customer({ commercialState: "paying" }),
    customer({ commercialState: "paying" }),
    customer({ commercialState: "grace_period" }),
    customer({ commercialState: "lapsed" }),
  ];

  it("counts paying now and failing payments apart, with no amount before the first computation", () => {
    const figure = payingFigure(customers, null);
    expect(figure).toEqual({ paying: 2, failing: 1, mrr: null });
    expect(payingSubText(figure)).toBe("1 failing");
    expect(payingSubText({ paying: 0, failing: 0, mrr: null })).toBe("None failing");
  });

  it("shows Stripe's monthly amount in the currency the data carries", () => {
    expect(payingSubText(payingFigure(customers, revenue(75_700)))).toBe("$757 a month · 1 failing");
    expect(payingSubText(payingFigure([], revenue(123_450, "eur")))).toBe("€1,234.50 a month");
  });

  it("says nothing when the figure is whole, and names what it leaves out otherwise", () => {
    expect(revenueCaveat(revenue(77_900))).toBeNull();
    expect(revenueCaveat(null)).toBeNull();
    expect(
      revenueCaveat({
        ...revenue(77_900),
        unreadableDiscounts: 1,
        otherCurrencies: [{ currency: "eur", subscriptions: 2 }],
        unpricedItems: 1,
      }),
    ).toBe(
      "1 discount could not be read, so it may be a little high. 2 subscriptions in EUR not included. 1 item with no fixed price not included.",
    );
  });
});

describe("trials ending", () => {
  it("counts trials ending in the next 7 days, split by how the customer is doing", () => {
    const customers = [
      customer({ commercialState: "trial", commercialEndsAt: "2026-08-24T13:00:00.000Z", productHealth: "active" }),
      customer({ commercialState: "trial", commercialEndsAt: "2026-08-25T13:00:00.000Z", productHealth: "quiet" }),
      customer({ commercialState: "trial", commercialEndsAt: "2026-08-26T13:00:00.000Z", productHealth: "dormant" }),
      customer({ commercialState: "trial", commercialEndsAt: "2026-08-30T13:00:00.000Z", productHealth: "never_active" }),
      // Already ended, beyond 7 days, or not a trial: not counted.
      customer({ commercialState: "trial", commercialEndsAt: "2026-08-23T12:00:00.000Z", productHealth: "active" }),
      customer({ commercialState: "trial", commercialEndsAt: "2026-08-30T13:00:01.000Z", productHealth: "active" }),
      customer({ commercialState: "paying", commercialEndsAt: "2026-08-24T13:00:00.000Z" }),
    ];

    const trials = trialsEnding(customers, SUMMER);
    expect(trials).toEqual({ total: 4, active: 1, quiet: 2, notStarted: 1 });
    expect(trialsSubText(trials)).toBe("1 active · 2 gone quiet · 1 not started");
    expect(trialsSubText(trialsEnding([], SUMMER))).toBe("None in the next 7 days");
  });
});

import { describe, expect, it } from "vitest";

import {
  activityFootnote,
  activitySeries,
  growthHeadline,
  payingCaption,
  payingSeries,
  recordedChangeSentence,
  signupFunnel,
  soFarSentence,
  type Funnel,
  type FunnelStep,
} from "@/features/growth/growth-model";
import type { CustomerListItem, DailyStatsDay } from "@/lib/types";

/**
 * The CRM's zone in these tests: one hour ahead of UTC in summer, on UTC in
 * winter, with the clocks changing on the last Sundays of March and October.
 */
const TZ = "Europe/Dublin";

/** Sunday 23 Aug 2026, 10:00 local: the week under way began Monday 17 Aug. */
const AS_OF = "2026-08-23T09:00:00.000Z";

function customer(overrides: Partial<CustomerListItem> = {}): CustomerListItem {
  return {
    accountId: overrides.accountId ?? `acct-${Math.random().toString(36).slice(2, 8)}`,
    displayName: "Someone",
    currentEmail: "someone@example.com",
    emailAliases: [],
    commercialState: "trial",
    commercialEndsAt: null,
    plan: null,
    productHealth: "active",
    lastActivityAt: null,
    createdAt: "2026-08-20T10:00:00.000Z",
    subscriptionActivatedAt: null,
    firstActivityAt: null,
    activityCount: null,
    recentActivityCount: null,
    source: null,
    trialStartedAt: null,
    followUpCount: 0,
    followUpDueAt: null,
    ...overrides,
  };
}

function day(date: string, payingAccounts: number, mrrAmount: number | null = null): DailyStatsDay {
  return {
    date,
    recordedAt: `${date}T04:31:00.000Z`,
    accounts: 10,
    byCommercialState: { signup: 1, trial: 2, paying: payingAccounts, grace_period: 0, lapsed: 0 },
    payingAccounts,
    trialAccounts: 2,
    activeAccounts: 6,
    mrrAmount,
    currency: mrrAmount === null ? null : "usd",
  };
}

describe("activitySeries: weeks", () => {
  it("plots the complete weeks before the one under way, zero-filled", () => {
    const four = activitySeries([], AS_OF, "4w", TZ);
    expect(four.period).toBe("week");
    expect(four.buckets.map((bucket) => bucket.date)).toEqual([
      "2026-07-20",
      "2026-07-27",
      "2026-08-03",
      "2026-08-10",
    ]);
    // Monday 00:00 local is 23:00 UTC the day before in summer.
    expect(four.buckets.at(-1)).toMatchObject({
      startsAt: "2026-08-09T23:00:00.000Z",
      endsAt: "2026-08-16T23:00:00.000Z",
      label: "10 Aug",
      title: "Week of 10 Aug 2026",
      signups: 0,
      subscriptions: 0,
    });
    expect(activitySeries([], AS_OF, "12w", TZ).buckets).toHaveLength(12);
    expect(activitySeries([], AS_OF, "12w", TZ).buckets[0]?.date).toBe("2026-05-25");
  });

  it("cuts at the local week boundary, not the UTC one", () => {
    // 00:30 local on Monday 17 Aug is still Sunday in UTC. The local week has
    // turned, so last week is complete and this sign-up is "so far".
    const mondayMorning = "2026-08-16T23:30:00.000Z";
    const series = activitySeries(
      [
        customer({ createdAt: "2026-08-16T22:59:59.000Z" }), // 23:59 local on Sunday: last week
        customer({ createdAt: "2026-08-16T23:00:00.000Z", subscriptionActivatedAt: "2026-08-16T23:10:00.000Z" }),
      ],
      mondayMorning,
      "4w",
      TZ,
    );
    expect(series.buckets.at(-1)).toMatchObject({ date: "2026-08-10", signups: 1, subscriptions: 0 });
    expect(series.soFar).toEqual({ signups: 1, subscriptions: 1 });
    expect(series.totals).toEqual({ signups: 1, subscriptions: 0 });
  });

  it("starts each week at local midnight across the October clock change", () => {
    const series = activitySeries([], "2026-11-10T12:00:00.000Z", "4w", TZ);
    expect(series.buckets.map((bucket) => [bucket.date, bucket.startsAt])).toEqual([
      ["2026-10-12", "2026-10-11T23:00:00.000Z"],
      ["2026-10-19", "2026-10-18T23:00:00.000Z"],
      ["2026-10-26", "2026-10-26T00:00:00.000Z"],
      ["2026-11-02", "2026-11-02T00:00:00.000Z"],
    ]);
  });

  it("counts sign-ups and first paid activations, and reports what it leaves out", () => {
    const series = activitySeries(
      [
        customer({ createdAt: "2026-08-11T09:00:00.000Z", subscriptionActivatedAt: "2026-08-20T09:00:00.000Z" }),
        customer({ createdAt: "2026-07-21T09:00:00.000Z", subscriptionActivatedAt: "2026-08-04T09:00:00.000Z" }),
        customer({ createdAt: "2026-01-02T09:00:00.000Z", subscriptionActivatedAt: "2026-01-20T09:00:00.000Z" }),
        customer({ createdAt: null }),
        // A creation time a moment ahead of asOf belongs to the week under way.
        customer({ createdAt: "2026-08-23T09:00:05.000Z" }),
      ],
      AS_OF,
      "4w",
      TZ,
    );
    expect(series.buckets.map((bucket) => [bucket.signups, bucket.subscriptions])).toEqual([
      [1, 0],
      [0, 0],
      [0, 1],
      [1, 0],
    ]);
    expect(series.totals).toEqual({ signups: 2, subscriptions: 1 });
    expect(series.soFar).toEqual({ signups: 1, subscriptions: 1 });
    expect(series.earlier).toEqual({ signups: 1, subscriptions: 1 });
    expect(series.undated).toBe(1);
    expect(activityFootnote(series)).toBe(
      "For accounts still on the books. 1 sign-up and 1 subscription earlier, 1 sign-up without a date.",
    );
    expect(activityFootnote(activitySeries([], AS_OF, "4w", TZ))).toBe("For accounts still on the books.");
  });
});

describe("activitySeries: all time by month", () => {
  it("runs from the first dated month to the last complete month", () => {
    const series = activitySeries(
      [
        customer({ createdAt: "2026-01-19T09:00:00.000Z" }),
        // 00:30 local on 1 Aug is still 31 Jul in UTC: August here.
        customer({ createdAt: "2026-07-31T23:30:00.000Z" }),
      ],
      AS_OF,
      "all",
      TZ,
    );
    expect(series.period).toBe("month");
    expect(series.buckets.map((bucket) => bucket.label)).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul"]);
    expect(series.buckets[0]).toMatchObject({ title: "January 2026", signups: 1 });
    expect(series.buckets.at(-1)).toMatchObject({ title: "July 2026", signups: 0 });
    expect(series.soFar.signups).toBe(1);
    expect(series.earlier).toEqual({ signups: 0, subscriptions: 0 });
  });

  it("shows at least six zero-filled months on an empty CRM", () => {
    const series = activitySeries([], AS_OF, "all", TZ);
    expect(series.buckets.map((bucket) => bucket.label)).toEqual(["Feb", "Mar", "Apr", "May", "Jun", "Jul"]);
    expect(series.totals).toEqual({ signups: 0, subscriptions: 0 });
  });
});

describe("soFarSentence", () => {
  it("is stated at zero, one and many", () => {
    expect(soFarSentence({ signups: 0, subscriptions: 0 })).toBe("0 sign-ups, 0 subscriptions.");
    expect(soFarSentence({ signups: 1, subscriptions: 1 })).toBe("1 sign-up, 1 subscription.");
    expect(soFarSentence({ signups: 5, subscriptions: 2 })).toBe("5 sign-ups, 2 subscriptions.");
  });
});

describe("payingSeries", () => {
  const activity = (range: "4w" | "12w" | "all", customers: CustomerListItem[] = []) =>
    activitySeries(customers, AS_OF, range, TZ);

  it("uses the recorded daily count once two complete days exist, ending yesterday", () => {
    const days = [day("2026-08-20", 3), day("2026-08-21", 3), day("2026-08-22", 4), day("2026-08-23", 9)];
    const series = payingSeries(days, [], AS_OF, "12w", activity("12w"), TZ);
    expect(series.kind).toBe("recorded");
    expect(series.points.map((point) => [point.key, point.value])).toEqual([
      ["2026-08-20", 3],
      ["2026-08-21", 3],
      ["2026-08-22", 4],
    ]);
    expect(payingCaption(series)).toBe("Recorded daily since 20 Aug 2026");
    expect(recordedChangeSentence(series)).toBe("Up 1 from 20 Aug to 22 Aug.");
  });

  it("states a fall and no change with both dates, and keeps the first recorded date in the caption", () => {
    const down = payingSeries([day("2026-06-01", 5), day("2026-08-21", 5), day("2026-08-22", 4)], [], AS_OF, "4w", activity("4w"), TZ);
    // The June day is outside 4 weeks but is when the record began.
    expect(down.points).toHaveLength(2);
    expect(payingCaption(down)).toBe("Recorded daily since 1 Jun 2026");
    expect(recordedChangeSentence(down)).toBe("Down 1 from 21 Aug to 22 Aug.");
    const flat = payingSeries([day("2026-08-21", 4), day("2026-08-22", 4)], [], AS_OF, "4w", activity("4w"), TZ);
    expect(recordedChangeSentence(flat)).toBe("No change from 21 Aug to 22 Aug.");
  });

  it("falls back to cumulative first paid activations by complete week with fewer than two days", () => {
    const customers = [
      customer({ subscriptionActivatedAt: "2026-01-10T09:00:00.000Z" }),
      customer({ subscriptionActivatedAt: "2026-08-04T09:00:00.000Z" }),
      customer({ subscriptionActivatedAt: "2026-08-20T09:00:00.000Z" }),
    ];
    // Today's record is not a complete day, so one day is not two.
    const series = payingSeries([day("2026-08-22", 2), day("2026-08-23", 3)], customers, AS_OF, "4w", activity("4w", customers), TZ);
    expect(series.kind).toBe("cumulative");
    // Activations before the range count towards the level; this week's does not.
    expect(series.points.map((point) => [point.key, point.value])).toEqual([
      ["2026-07-20", 1],
      ["2026-07-27", 1],
      ["2026-08-03", 2],
      ["2026-08-10", 2],
    ]);
    expect(recordedChangeSentence(series)).toBeNull();
    expect(payingCaption(series)).toBe("Cumulative first paid activations, by complete week");
    expect(payingCaption(payingSeries([], customers, AS_OF, "all", activity("all", customers), TZ))).toBe(
      "Cumulative first paid activations, by complete month",
    );
  });
});

describe("signupFunnel", () => {
  it("counts only weekly cohorts whose 21 days are up, and leaves newer customers pending", () => {
    // Today is 23 Aug, so 21 days back is 2 Aug and the newest complete cohort
    // is the week of 20 Jul (it ended at 27 Jul 00:00 local).
    const funnel = signupFunnel(
      [
        customer({ createdAt: "2026-07-26T22:59:00.000Z" }), // 23:59 local on Sunday 26 Jul: in
        customer({ createdAt: "2026-07-26T23:00:00.000Z" }), // Monday 27 Jul: pending
        customer({ createdAt: "2026-08-18T09:00:00.000Z" }), // this week: neither
      ],
      AS_OF,
      "12w",
      TZ,
    );
    expect(funnel.customers).toBe(1);
    expect(funnel.pending).toBe(1);
  });

  it("builds each step from dated evidence inside its window", () => {
    const created = "2026-06-01T09:00:00.000Z";
    const funnel = signupFunnel(
      [
        customer({ createdAt: created, firstActivityAt: "2026-06-03T09:00:00.000Z", subscriptionActivatedAt: "2026-06-15T09:00:00.000Z", commercialState: "paying" }),
        customer({ createdAt: created, firstActivityAt: "2026-06-03T09:00:00.000Z", subscriptionActivatedAt: "2026-07-10T09:00:00.000Z", commercialState: "paying" }),
        customer({ createdAt: created, firstActivityAt: "2026-06-12T09:00:00.000Z" }),
        customer({ createdAt: created, commercialState: "paying" }), // paying, no date
        customer({ createdAt: created }),
        customer({ createdAt: created, trialStartedAt: "2026-06-02T09:00:00.000Z" }),
      ],
      AS_OF,
      "12w",
      TZ,
    );
    expect(funnel.steps.map((step) => [step.label, step.count, step.share])).toEqual([
      ["Signed up", 6, 100],
      ["Started a trial", 3, 50],
      ["Active by day 7", 2, 33],
      ["Paid by day 21", 1, 17],
    ]);
    expect(funnel.undatedPaid).toBe(1);
  });

  it("is zero, not NaN, on an empty CRM and honours the range", () => {
    const empty = signupFunnel([], AS_OF, "all", TZ);
    expect(empty.steps.every((step) => step.count === 0 && step.share === 0)).toBe(true);
    const old = [customer({ createdAt: "2026-01-05T09:00:00.000Z" })];
    expect(signupFunnel(old, AS_OF, "12w", TZ).customers).toBe(0);
    expect(signupFunnel(old, AS_OF, "all", TZ).customers).toBe(1);
  });
});

function steps(...counts: number[]): FunnelStep[] {
  const keys = ["signed_up", "trial", "used", "paid"] as const;
  return counts.map((count, index) => ({ key: keys[index] ?? "paid", label: "", count, share: 0 }));
}

function funnelOf(customers: number, paid: number, pending = 0): Funnel {
  return { customers, pending, undatedPaid: 0, steps: steps(customers, customers, customers, paid) };
}

describe("growthHeadline", () => {
  it("stays true at zero", () => {
    expect(growthHeadline(0, funnelOf(0, 0), "12w")).toEqual({
      answer: "No paying customers right now.",
      secondary: "No customer signed up in the last 12 weeks.",
    });
    expect(growthHeadline(0, funnelOf(0, 0), "all").secondary).toBe("No customer has reached day 21 yet.");
  });

  it("says the window is not up rather than giving a rate", () => {
    expect(growthHeadline(1, funnelOf(0, 0, 1), "4w")).toEqual({
      answer: "1 paying customer.",
      secondary: "The 1 customer from the last 4 weeks has not reached day 21 yet.",
    });
    expect(growthHeadline(2, funnelOf(0, 0, 3), "12w").secondary).toBe(
      "None of the 3 customers from the last 12 weeks has reached day 21 yet.",
    );
  });

  it("gives the share from complete cohorts", () => {
    expect(growthHeadline(41, funnelOf(24, 3), "12w")).toEqual({
      answer: "41 paying customers.",
      secondary: "3 of 24 customers from the last 12 weeks paid within 21 days of signing up.",
    });
    expect(growthHeadline(41, funnelOf(24, 3), "all").secondary).toBe(
      "3 of 24 customers paid within 21 days of signing up.",
    );
    expect(growthHeadline(41, funnelOf(7, 0), "4w").secondary).toBe(
      "None of the 7 customers from the last 4 weeks paid within 21 days of signing up.",
    );
    expect(growthHeadline(41, funnelOf(1, 1), "4w").secondary).toBe(
      "The 1 customer from the last 4 weeks paid within 21 days of signing up.",
    );
    expect(growthHeadline(41, funnelOf(1, 0), "4w").secondary).toBe(
      "The 1 customer from the last 4 weeks did not pay within 21 days of signing up.",
    );
  });
});

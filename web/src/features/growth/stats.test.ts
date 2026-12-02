import { describe, expect, it } from "vitest";

import { activeTotal, shareOf, signupSources, summarize } from "@/features/growth/stats";
import { customer as baseCustomer } from "@/test/customer";
import type { CustomerListItem } from "@/lib/types";

function customer(overrides: Partial<CustomerListItem> = {}): CustomerListItem {
  return baseCustomer({ commercialState: "paying", productHealth: "active", ...overrides });
}

describe("summarize", () => {
  it("counts an empty CRM without inventing anything", () => {
    const stats = summarize([]);

    expect(stats.accounts).toBe(0);
    // Every bucket exists at zero, so the screen renders rows rather than gaps.
    expect(stats.commercial.paying).toBe(0);
    expect(stats.health.active).toBe(0);
  });

  it("counts accounts by commercial state", () => {
    const stats = summarize([
      customer({ accountId: "a", commercialState: "paying" }),
      customer({ accountId: "b", commercialState: "paying" }),
      customer({ accountId: "c", commercialState: "trial" }),
      customer({ accountId: "d", commercialState: "grace_period" }),
      customer({ accountId: "e", commercialState: "lapsed" }),
    ]);

    expect(stats.accounts).toBe(5);
    expect(stats.commercial.paying).toBe(2);
    expect(stats.commercial.trial).toBe(1);
    expect(stats.commercial.grace_period).toBe(1);
    expect(stats.commercial.lapsed).toBe(1);
    expect(stats.commercial.signup).toBe(0);
  });

  it("keeps unknown health out of the health buckets", () => {
    // A null health means activity is not tracked. Folding it into
    // `never_active` would report a state nobody determined.
    const stats = summarize([
      customer({ accountId: "a", productHealth: null }),
      customer({ accountId: "b", productHealth: "dormant" }),
    ]);

    expect(stats.healthUnknown).toBe(1);
    expect(stats.health.dormant).toBe(1);
    expect(stats.health.never_active).toBe(0);
  });
});

describe("activeTotal", () => {
  it("is the active count when activity is tracked", () => {
    const stats = summarize([customer({ productHealth: "active" }), customer({ productHealth: "dormant" })]);
    expect(activeTotal(stats, { activeAccounts: 1 })).toBe(1);
    expect(activeTotal(stats, null)).toBe(1);
  });

  it("says Not tracked, never zero, when the daily record or the list says activity is not tracked", () => {
    const tracked = summarize([customer({ productHealth: "dormant" })]);
    expect(activeTotal(tracked, { activeAccounts: null })).toBe("Not tracked");
    const untracked = summarize([customer({ productHealth: null }), customer({ productHealth: null })]);
    expect(activeTotal(untracked, null)).toBe("Not tracked");
  });

  it("is zero for an empty CRM that does track activity", () => {
    expect(activeTotal(summarize([]), { activeAccounts: 0 })).toBe(0);
  });
});

describe("shareOf", () => {
  it("returns whole percentages", () => {
    expect(shareOf(1, 4)).toBe(25);
    expect(shareOf(1, 3)).toBe(33);
    expect(shareOf(3, 3)).toBe(100);
  });

  it("returns zero rather than NaN on an empty CRM", () => {
    expect(shareOf(0, 0)).toBe(0);
  });
});

describe("signupSources", () => {
  it("groups sign-ups by source with trials, activity and payers, most sign-ups first", () => {
    const rows = signupSources([
      customer({ accountId: "a", source: "newsletter", commercialState: "trial", trialStartedAt: "2026-07-30T00:00:00.000Z", firstActivityAt: "2026-08-01T00:00:00.000Z" }),
      // Paid without a trial: the subscription date is the evidence.
      customer({ accountId: "b", source: "newsletter", commercialState: "paying", trialStartedAt: null, subscriptionActivatedAt: "2026-08-10T00:00:00.000Z", firstActivityAt: "2026-08-01T00:00:00.000Z" }),
      customer({ accountId: "c", source: null, commercialState: "signup", trialStartedAt: null, firstActivityAt: null }),
      customer({ accountId: "f", source: "newsletter", commercialState: "trial", trialStartedAt: "2026-08-02T00:00:00.000Z", firstActivityAt: null }),
    ]);

    expect(rows).toEqual([
      { source: "newsletter", signups: 3, trials: 3, active: 2, paying: 1 },
      { source: "Unknown", signups: 1, trials: 0, active: 0, paying: 0 },
    ]);
  });
});

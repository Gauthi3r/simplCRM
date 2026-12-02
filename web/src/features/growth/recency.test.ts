import { describe, expect, it } from "vitest";

import { activityRecency, RECENCY_ORDER } from "@/features/growth/recency";
import type { CustomerListItem } from "@/lib/types";
import { customer } from "@/test/customer";

/** A Sunday morning, so the current week started six days earlier. */
const AS_OF = "2026-08-23T09:00:00.000Z";

describe("activityRecency", () => {
  const DAY = 86_400_000;
  const asOfMs = Date.parse(AS_OF);
  const daysAgo = (days: number) => new Date(asOfMs - days * DAY).toISOString();

  function counts(customers: CustomerListItem[]): Record<string, number> {
    return Object.fromEntries(
      activityRecency(customers, AS_OF).map((bucket) => [bucket.key, bucket.count]),
    );
  }

  it("keeps the six buckets in reading order, every one present", () => {
    expect(activityRecency([], AS_OF).map((bucket) => bucket.key)).toEqual([
      ...RECENCY_ORDER,
    ]);
  });

  it("buckets by whole days since the last activity", () => {
    expect(
      counts([
        customer({ lastActivityAt: daysAgo(0.5) }),
        customer({ lastActivityAt: daysAgo(1) }),
        customer({ lastActivityAt: daysAgo(7) }),
        customer({ lastActivityAt: daysAgo(7.9) }),
        customer({ lastActivityAt: daysAgo(8) }),
        customer({ lastActivityAt: daysAgo(14) }),
        customer({ lastActivityAt: daysAgo(15) }),
        customer({ lastActivityAt: daysAgo(30) }),
        customer({ lastActivityAt: daysAgo(31) }),
        customer({ lastActivityAt: null }),
      ]),
    ).toEqual({
      today: 1,
      week: 3,
      fortnight: 2,
      month: 2,
      older: 1,
      never: 1,
    });
  });

  it("treats activity stamped ahead of asOf as today", () => {
    expect(counts([customer({ lastActivityAt: daysAgo(-0.1) })]).today).toBe(1);
  });
});

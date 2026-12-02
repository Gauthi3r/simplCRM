import { describe, expect, it } from "vitest";

import { filterFeed, latestFeed, whenLabel } from "./latest-feed";
import { customer } from "@/test/customer";

const TZ = "UTC";
const AS_OF = "2026-08-23T09:00:00.000Z"; // Sunday 09:00 UTC

describe("Latest feed", () => {
  const payer = customer({
    accountId: "payer",
    displayName: "Rosa Lindqvist",
    currentEmail: "rosa@example.net",
    createdAt: "2026-08-08T08:00:00.000Z",
    subscriptionActivatedAt: "2026-08-22T10:00:00.000Z",
    plan: { amount: 2900, currency: "usd", interval: "month", name: "Pro" },
    source: "newsletter",
  });
  const fresh = customer({
    accountId: "fresh",
    displayName: null,
    currentEmail: "hello@example.com",
    createdAt: "2026-08-23T07:42:00.000Z",
    source: null,
  });

  it("merges sign-ups and first paid activations, newest first", () => {
    expect(latestFeed([payer, fresh], TZ).map((event) => event.id)).toEqual([
      "signup:fresh",
      "subscription:payer",
      "signup:payer",
    ]);
  });

  it("names the plan on a subscription and the source on a sign-up", () => {
    const byId = new Map(latestFeed([payer, fresh], TZ).map((event) => [event.id, event]));

    expect(byId.get("subscription:payer")).toMatchObject({
      pill: "Subscribed · $29",
      pillTone: "paying",
      context: "14 days after sign-up",
      email: "rosa@example.net",
    });
    expect(byId.get("signup:payer")).toMatchObject({ pill: "Signed Up", context: "newsletter" });
    expect(byId.get("signup:fresh")).toMatchObject({ name: "hello@example.com", context: "" });
  });

  it("leaves out an account with no dates, rather than inventing one", () => {
    expect(latestFeed([customer({ createdAt: null })], TZ)).toEqual([]);
  });

  it("filters to sign-ups or subscriptions", () => {
    const feed = latestFeed([payer, fresh], TZ);
    expect(filterFeed(feed, "signups").map((event) => event.kind)).toEqual(["signup", "signup"]);
    expect(filterFeed(feed, "subscriptions").map((event) => event.kind)).toEqual(["subscription"]);
    expect(filterFeed(feed, "all")).toHaveLength(3);
  });

  it("says when the way a person would, on the CRM's clock", () => {
    expect(whenLabel("2026-08-23T07:42:00.000Z", AS_OF, TZ)).toBe("07:42");
    expect(whenLabel("2026-08-23T07:42:00.000Z", AS_OF, "Asia/Tokyo")).toBe("16:42");
    expect(whenLabel("2026-08-22T10:00:00.000Z", AS_OF, TZ)).toBe("Yesterday");
    expect(whenLabel("2026-08-20T10:00:00.000Z", AS_OF, TZ)).toBe("Thu");
    expect(whenLabel("2026-08-08T10:00:00.000Z", AS_OF, TZ)).toBe("8 Aug");
    // A moment ahead of asOf is today, not the future.
    expect(whenLabel("2026-08-23T09:00:30.000Z", AS_OF, TZ)).toBe("09:00");
  });
});

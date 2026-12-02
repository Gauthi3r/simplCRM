/**
 * The customer projection's pure parts: building one record from Auth, the
 * profile document, the activity summary and the Stripe copy, and the small
 * guards the triggers rely on.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Timestamp } from "firebase-admin/firestore";

import {
  activityTimestamp,
  activityUidOf,
  buildCrmAccount,
  eventTimestamp,
  isOperatorAccount,
  isRecentActivity,
  mergeActivityBounds,
  normalizeEmail,
  profileChangeMatters,
  readFieldPath,
  sourceOf,
  type ActivitySummary,
  type CrmProfileFields,
} from "./accounts";
import { NO_BILLING, type DerivedBilling } from "./billing";
import { CRM_PROJECTION_VERSION } from "./types";

const NOW = Timestamp.fromDate(new Date("2026-06-15T12:00:00.000Z"));
const DAY_MS = 86_400_000;
const HEALTH = { activeThroughDays: 7, quietThroughDays: 13 };
const FIELDS: CrmProfileFields = {
  email: "email",
  displayName: "profile.name",
  createdAt: "createdAt",
  source: "source",
};

function daysAgo(days: number): Timestamp {
  return Timestamp.fromMillis(NOW.toMillis() - days * DAY_MS);
}

function build(overrides: Partial<Parameters<typeof buildCrmAccount>[0]> = {}) {
  return buildCrmAccount({
    uid: "user-1",
    authUser: {
      email: "Ada@Example.com",
      displayName: "Ada from Auth",
      metadata: { creationTime: "Mon, 01 Jun 2026 09:00:00 GMT", lastSignInTime: "Sun, 14 Jun 2026 08:00:00 GMT" },
    },
    profile: null,
    profileFields: FIELDS,
    previousEmailAliases: [],
    activity: null,
    billing: NO_BILLING,
    now: NOW,
    health: HEALTH,
    ...overrides,
  });
}

describe("buildCrmAccount", () => {
  it("builds a minimal record from Auth alone", () => {
    const account = build();
    assert.equal(account.accountId, "user-1");
    assert.equal(account.currentEmail, "ada@example.com");
    assert.deepEqual(account.emailAliases, ["ada@example.com"]);
    assert.equal(account.displayName, "Ada from Auth");
    assert.equal(account.commercialState, "signup");
    assert.equal(account.authCreatedAt?.toDate().toISOString(), "2026-06-01T09:00:00.000Z");
    assert.equal(account.lastSignedInAt?.toDate().toISOString(), "2026-06-14T08:00:00.000Z");
    assert.equal(account.source, null);
    assert.equal(account.projectedAt, NOW);
    assert.equal(account.projectionVersion, CRM_PROJECTION_VERSION);
  });

  it("reports activity as not tracked, not as never active, when no source is configured", () => {
    const account = build();
    assert.equal(account.productHealth, null);
    assert.equal(account.activityCount, null);
    assert.equal(account.recentActivityCount, null);
    assert.equal(account.lastActivityAt, null);
  });

  it("derives health and copies the counts from the activity summary", () => {
    const activity: ActivitySummary = {
      firstActivityAt: daysAgo(60),
      lastActivityAt: daysAgo(10),
      activityCount: 42,
      recentActivityCount: 5,
    };
    const account = build({ activity });
    assert.equal(account.productHealth, "quiet");
    assert.equal(account.activityCount, 42);
    assert.equal(account.recentActivityCount, 5);
    assert.equal(account.firstActivityAt, activity.firstActivityAt);

    const none = build({
      activity: { firstActivityAt: null, lastActivityAt: null, activityCount: 0, recentActivityCount: 0 },
    });
    assert.equal(none.productHealth, "never_active");
    assert.equal(none.activityCount, 0);
  });

  it("prefers the Auth address and keeps earlier ones as aliases", () => {
    const account = build({
      profile: { email: "ada.old@example.com" },
      previousEmailAliases: ["ADA.FIRST@example.com", "not trimmed  "],
    });
    assert.equal(account.currentEmail, "ada@example.com");
    assert.deepEqual(account.emailAliases, [
      "ada@example.com",
      "ada.first@example.com",
      "ada.old@example.com",
      "not trimmed",
    ]);
  });

  it("falls back to the profile for the address, the creation time and the name", () => {
    const account = build({
      authUser: {},
      profile: { email: " Grace@Example.org ", createdAt: daysAgo(3), profile: { name: "Grace" } },
    });
    assert.equal(account.currentEmail, "grace@example.org");
    assert.equal(account.authCreatedAt?.toMillis(), daysAgo(3).toMillis());
    assert.equal(account.displayName, "Grace");
  });

  it("prefers the profile's display name over Auth's, and ignores a blank one", () => {
    assert.equal(build({ profile: { profile: { name: "Ada L." } } }).displayName, "Ada L.");
    assert.equal(build({ profile: { profile: { name: "   " } } }).displayName, "Ada from Auth");
  });

  it("reads the source field through its shape check", () => {
    assert.equal(build({ profile: { source: "spring-launch" } }).source, "spring-launch");
    assert.equal(build({ profile: { source: "<script>" } }).source, null);
    assert.equal(build({ profile: { source: 7 } }).source, null);
  });

  it("ignores every profile field the configuration leaves out", () => {
    const account = build({ profile: { email: "x@example.net", source: "ads" }, profileFields: {} });
    assert.equal(account.source, null);
    assert.deepEqual(account.emailAliases, ["ada@example.com"]);
  });

  it("copies the commercial facts from the Stripe copy", () => {
    const billing: DerivedBilling = {
      commercialState: "trial",
      commercialEndsAt: new Date("2026-06-20T00:00:00.000Z"),
      subscriptionActivatedAt: null,
      trialStartedAt: new Date("2026-06-06T00:00:00.000Z"),
      trialEndsAt: new Date("2026-06-20T00:00:00.000Z"),
      plan: { amount: 2900, currency: "usd", interval: "month", name: "Pro" },
      stripeCustomerId: "cus_123",
    };
    const account = build({ billing });
    assert.equal(account.commercialState, "trial");
    assert.equal(account.commercialEndsAt?.toDate().toISOString(), "2026-06-20T00:00:00.000Z");
    assert.equal(account.trialStartedAt?.toDate().toISOString(), "2026-06-06T00:00:00.000Z");
    assert.deepEqual(account.plan, billing.plan);
    assert.equal(account.stripeCustomerId, "cus_123");
  });

  it("degrades an out-of-range date to null instead of throwing", () => {
    const account = build({
      billing: { ...NO_BILLING, commercialEndsAt: new Date(8.64e15) },
      authUser: { metadata: { creationTime: "not a date" } },
    });
    assert.equal(account.commercialEndsAt, null);
    assert.equal(account.authCreatedAt, null);
  });
});

describe("mergeActivityBounds", () => {
  it("moves the first activity earlier and the last later, never the other way", () => {
    const current = { firstActivityAt: daysAgo(10), lastActivityAt: daysAgo(5) };
    assert.deepEqual(mergeActivityBounds(current, daysAgo(7)), current);
    assert.deepEqual(mergeActivityBounds(current, daysAgo(1)), { firstActivityAt: daysAgo(10), lastActivityAt: daysAgo(1) });
    assert.deepEqual(mergeActivityBounds(current, daysAgo(20)), { firstActivityAt: daysAgo(20), lastActivityAt: daysAgo(5) });
    assert.deepEqual(mergeActivityBounds({ firstActivityAt: null, lastActivityAt: null }, daysAgo(2)), {
      firstActivityAt: daysAgo(2),
      lastActivityAt: daysAgo(2),
    });
  });
});

describe("profileChangeMatters", () => {
  it("is true for a created or deleted profile", () => {
    assert.equal(profileChangeMatters(null, {}, FIELDS), true);
    assert.equal(profileChangeMatters({}, null, FIELDS), true);
  });

  it("is true only when a configured field changed", () => {
    assert.equal(profileChangeMatters({ lastSeen: 1 }, { lastSeen: 2 }, FIELDS), false);
    assert.equal(profileChangeMatters({ source: "a" }, { source: "b" }, FIELDS), true);
    assert.equal(profileChangeMatters({ profile: { name: "A" } }, { profile: { name: "B" } }, FIELDS), true);
  });

  it("compares Timestamps by value", () => {
    assert.equal(
      profileChangeMatters({ createdAt: Timestamp.fromMillis(5) }, { createdAt: Timestamp.fromMillis(5) }, FIELDS),
      false,
    );
  });
});

describe("guards", () => {
  it("reads a dotted path through own properties only", () => {
    assert.equal(readFieldPath({ a: { b: "c" } }, "a.b"), "c");
    assert.equal(readFieldPath({ a: "c" }, "a.b"), undefined);
    assert.equal(readFieldPath({}, "constructor"), undefined);
    assert.equal(readFieldPath(null, "a"), undefined);
  });

  it("normalises an address and drops a blank one", () => {
    assert.equal(normalizeEmail("  A@Example.COM "), "a@example.com");
    assert.equal(normalizeEmail("   "), null);
    assert.equal(normalizeEmail(3), null);
  });

  it("keeps a source short and plain", () => {
    assert.equal(sourceOf(" newsletter "), "newsletter");
    assert.equal(sourceOf("x".repeat(61)), null);
  });

  it("accepts only a uid that is safe as a document id", () => {
    assert.equal(activityUidOf(" user-1 "), "user-1");
    for (const bad of [null, 7, "", "a/b", "..", "x".repeat(129)]) {
      assert.equal(activityUidOf(bad), null, String(bad));
    }
  });

  it("reads the event time and refuses a missing or bad one", () => {
    assert.equal(eventTimestamp("2026-06-15T12:00:00.000Z").toMillis(), NOW.toMillis());
    assert.throws(() => eventTimestamp(undefined), /missing/);
    assert.throws(() => eventTimestamp("yesterday"), /invalid/);
  });
});

describe("activityTimestamp", () => {
  const EVENT = "2026-06-15T12:00:00.000Z";

  it("uses the configured timestamp field, the clock the daily rebuild counts by", () => {
    const written = Timestamp.fromDate(new Date("2026-05-01T08:30:00.000Z"));
    assert.equal(activityTimestamp(written, EVENT).toMillis(), written.toMillis());
  });

  it("falls back to the event time when the field is missing or not a timestamp", () => {
    for (const value of [undefined, null, "2026-05-01", 1_700_000_000_000, { seconds: 1 }]) {
      assert.equal(activityTimestamp(value, EVENT).toMillis(), NOW.toMillis(), String(value));
    }
  });

  it("counts an activity as recent only inside the last 30 days, as the rebuild does", () => {
    const now = NOW.toDate();
    assert.equal(isRecentActivity(Timestamp.fromMillis(NOW.toMillis() - 29 * DAY_MS), now), true);
    assert.equal(isRecentActivity(Timestamp.fromMillis(NOW.toMillis() - 31 * DAY_MS), now), false);
  });
});

describe("isOperatorAccount", () => {
  const OPERATORS = ["Founder@Example.org"];

  it("recognises an operator by the Auth address, whatever its case", () => {
    assert.equal(isOperatorAccount({ email: " founder@example.ORG " }, OPERATORS), true);
  });

  it("keeps every other user, including one with no address", () => {
    assert.equal(isOperatorAccount({ email: "customer@example.com" }, OPERATORS), false);
    assert.equal(isOperatorAccount({}, OPERATORS), false);
    assert.equal(isOperatorAccount({ email: "founder@example.org" }, []), false);
  });
});

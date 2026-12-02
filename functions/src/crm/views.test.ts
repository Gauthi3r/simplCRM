/**
 * The pure portal views: Today's buckets and boundaries, the customer list's
 * filters, search and orderings, and the detail view's refusal to show
 * another account's records.
 *
 *   cd functions && npm run build && node --test lib/crm/views.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Timestamp } from "firebase-admin/firestore";

import type { CrmAccount } from "./types";
import {
  buildCrmCustomerDetailView,
  buildCrmCustomerListView,
  buildCrmTodayView,
  parseCustomerQuery,
  type CrmFollowUpSource,
  type CrmNoteSource,
} from "./views";

const DAY_MS = 86_400_000;
const NOW = new Date("2026-06-15T12:00:00.000Z");
const TODAY_START = new Date("2026-06-15T00:00:00.000Z");
const TODAY_END = new Date("2026-06-15T23:59:59.999Z");

function at(offsetMs: number): Timestamp {
  return Timestamp.fromMillis(NOW.getTime() + offsetMs);
}

function account(overrides: Partial<CrmAccount> = {}): CrmAccount {
  return {
    accountId: "acct-a",
    currentEmail: "ada@example.com",
    emailAliases: ["ada@example.com"],
    displayName: "Ada Example",
    commercialState: "signup",
    commercialEndsAt: null,
    subscriptionActivatedAt: null,
    trialStartedAt: null,
    trialEndsAt: null,
    plan: null,
    productHealth: "active",
    firstActivityAt: null,
    lastActivityAt: null,
    activityCount: 0,
    recentActivityCount: 0,
    authCreatedAt: at(-60 * DAY_MS),
    lastSignedInAt: null,
    source: null,
    stripeCustomerId: null,
    projectedAt: at(-3_600_000),
    projectionVersion: 1,
    ...overrides,
  };
}

function followUp(overrides: Partial<CrmFollowUpSource> = {}): CrmFollowUpSource {
  return {
    followUpId: "fu-1",
    accountId: "acct-a",
    title: "Check in about the import",
    reason: "Asked for a call",
    dueAt: new Date(NOW.getTime() + 3_600_000),
    createdAt: new Date(NOW.getTime() - DAY_MS),
    updatedAt: new Date(NOW.getTime() - DAY_MS),
    createdVia: "portal",
    ...overrides,
  };
}

function today(accounts: CrmAccount[], followUps: CrmFollowUpSource[] = []) {
  return buildCrmTodayView({ accounts, followUps, now: NOW, todayStart: TODAY_START, todayEnd: TODAY_END });
}

function kinds(items: Array<{ kind: string }>): string[] {
  return items.map((item) => item.kind);
}

describe("buildCrmTodayView", () => {
  it("puts an overdue follow-up in needsYou, a later one today in today, and tomorrow's nowhere", () => {
    const view = today(
      [account()],
      [
        followUp({ followUpId: "late", dueAt: new Date(NOW.getTime() - 1) }),
        followUp({ followUpId: "soon", dueAt: TODAY_END }),
        followUp({ followUpId: "tomorrow", dueAt: new Date(TODAY_END.getTime() + 1) }),
      ],
    );
    assert.deepEqual(
      view.needsYou.map((item) => [item.followUpId, item.priority]),
      [["late", "urgent"]],
    );
    assert.deepEqual(
      view.today.map((item) => [item.followUpId, item.priority]),
      [["soon", "high"]],
    );
    assert.equal(view.needsYou[0].itemId, "follow_up:acct-a:late");
    assert.equal(view.needsYou[0].canComplete, true);
    assert.equal(view.needsYou[0].reason, "Check in about the import");
  });

  it("skips a follow-up whose account has no projection", () => {
    const view = today([account()], [followUp({ accountId: "gone", dueAt: new Date(NOW.getTime() - 1) })]);
    assert.equal(view.needsYou.length, 0);
  });

  it("flags a failed payment and a dormant payer, neither completable", () => {
    const view = today([
      account({ accountId: "grace", commercialState: "grace_period" }),
      account({ accountId: "quiet", commercialState: "paying", productHealth: "dormant", lastActivityAt: at(-20 * DAY_MS) }),
      account({ accountId: "fine", commercialState: "paying", productHealth: "quiet" }),
    ]);
    assert.deepEqual(kinds(view.needsYou), ["grace_period", "dormant_paying"]);
    assert.equal(view.needsYou[0].priority, "urgent");
    assert.equal(view.needsYou[1].occurredAt, at(-20 * DAY_MS).toDate().toISOString());
    assert.ok(view.needsYou.every((item) => !item.canComplete));
  });

  it("does not treat an untracked health as dormant", () => {
    const view = today([account({ commercialState: "paying", productHealth: null })]);
    assert.equal(view.needsYou.length, 0);
  });

  it("lists a trial ending within three days, strictly after now", () => {
    const view = today([
      account({ accountId: "inside", commercialState: "trial", commercialEndsAt: at(3 * DAY_MS) }),
      account({ accountId: "outside", commercialState: "trial", commercialEndsAt: at(3 * DAY_MS + 1) }),
      account({ accountId: "ended", commercialState: "trial", commercialEndsAt: at(0) }),
    ]);
    assert.deepEqual(
      view.today.map((item) => item.accountId),
      ["inside"],
    );
  });

  it("lists sign-ups and first payments of the last seven days, inclusive, and none from the future", () => {
    const view = today([
      account({ accountId: "edge", authCreatedAt: at(-7 * DAY_MS) }),
      account({ accountId: "old", authCreatedAt: at(-7 * DAY_MS - 1) }),
      account({ accountId: "future", authCreatedAt: at(1_000) }),
      account({ accountId: "paid", commercialState: "paying", subscriptionActivatedAt: at(-DAY_MS) }),
      account({ accountId: "lapsed", commercialState: "lapsed", subscriptionActivatedAt: at(-DAY_MS) }),
    ]);
    assert.deepEqual(
      view.recent.map((item) => `${item.kind}:${item.accountId}`).sort(),
      ["new_signup:edge", "new_subscription:paid"],
    );
  });

  it("orders by priority, then the date asked about, then the label", () => {
    const view = today(
      [account({ accountId: "b", displayName: "Bea" }), account({ accountId: "c", displayName: "Cal", commercialState: "grace_period" })],
      [followUp({ accountId: "b", dueAt: new Date(NOW.getTime() - 1) })],
    );
    assert.deepEqual(
      view.needsYou.map((item) => item.accountLabel),
      ["Bea", "Cal"],
    );
  });

  it("refuses day bounds that do not contain now", () => {
    assert.throws(() =>
      buildCrmTodayView({ accounts: [], followUps: [], now: NOW, todayStart: new Date(NOW.getTime() + 1), todayEnd: TODAY_END }),
    );
    assert.throws(() =>
      buildCrmTodayView({ accounts: [], followUps: [], now: NOW, todayStart: TODAY_START, todayEnd: new Date(NOW.getTime() - 1) }),
    );
  });

  it("falls back from the display name to the email to the id for the label", () => {
    const view = today([
      account({ accountId: "x1", displayName: " ", currentEmail: "bo@example.com", commercialState: "grace_period" }),
      account({ accountId: "x2", displayName: null, currentEmail: null, commercialState: "grace_period" }),
    ]);
    assert.deepEqual(view.needsYou.map((item) => item.accountLabel).sort(), ["bo@example.com", "x2"]);
    assert.equal(view.needsYou.find((item) => item.accountId === "x2")?.accountEmail, null);
  });
});

describe("parseCustomerQuery", () => {
  it("fills defaults and trims the search", () => {
    assert.deepEqual(parseCustomerQuery({ query: "  ada " }), {
      query: "ada",
      commercial: "all",
      health: "all",
      sort: "attention",
    });
    assert.deepEqual(parseCustomerQuery(undefined), parseCustomerQuery({}));
  });

  it("refuses unknown keys, unknown values and over-long searches", () => {
    assert.throws(() => parseCustomerQuery({ limit: 5 }), /Unknown customer query field: limit/);
    assert.throws(() => parseCustomerQuery({ health: "sleepy" }), /health must be one of/);
    assert.throws(() => parseCustomerQuery({ query: "x".repeat(201) }), /200 characters/);
    assert.throws(() => parseCustomerQuery([]), /must be an object/);
    assert.throws(() => parseCustomerQuery({ query: 3 }), /query must be a string/);
  });

  it("accepts every health filter", () => {
    for (const health of ["active", "quiet", "dormant", "never_active"]) {
      assert.equal(parseCustomerQuery({ health }).health, health);
    }
  });
});

describe("buildCrmCustomerListView", () => {
  const accounts = [
    account({ accountId: "a1", displayName: "Ada", currentEmail: "ada@example.com", emailAliases: ["ada@example.com"], commercialState: "trial", productHealth: "active", lastActivityAt: at(-DAY_MS), authCreatedAt: at(-30 * DAY_MS) }),
    account({ accountId: "a2", displayName: "Bo", currentEmail: "bo@example.com", emailAliases: ["bo@example.com"], commercialState: "grace_period", productHealth: "quiet", lastActivityAt: at(-10 * DAY_MS), authCreatedAt: at(-20 * DAY_MS) }),
    account({ accountId: "a3", displayName: "Cy", currentEmail: "cy@example.com", commercialState: "lapsed", productHealth: "never_active", authCreatedAt: at(-10 * DAY_MS), emailAliases: ["cy@example.com", "old-cy@example.org"] }),
    account({ accountId: "a4", displayName: "Di", currentEmail: "di@example.com", emailAliases: ["di@example.com"], commercialState: "paying", productHealth: "dormant", lastActivityAt: at(-40 * DAY_MS), authCreatedAt: at(-90 * DAY_MS) }),
  ];

  function list(query: Record<string, unknown>, followUps: CrmFollowUpSource[] = []) {
    return buildCrmCustomerListView({ accounts, followUps, query: parseCustomerQuery(query), now: NOW });
  }

  function ids(query: Record<string, unknown>, followUps: CrmFollowUpSource[] = []): string[] {
    return list(query, followUps).customers.map((customer) => customer.accountId);
  }

  it("filters by commercial state, with lapsed covering the grace period", () => {
    assert.deepEqual(ids({ commercial: "lapsed", sort: "name" }), ["a2", "a3"]);
    assert.deepEqual(ids({ commercial: "paying" }), ["a4"]);
  });

  it("filters by health", () => {
    assert.deepEqual(ids({ health: "never_active" }), ["a3"]);
    assert.deepEqual(ids({ health: "dormant" }), ["a4"]);
  });

  it("searches names, every address and the id, case-insensitively", () => {
    assert.deepEqual(ids({ query: "OLD-CY" }), ["a3"]);
    assert.deepEqual(ids({ query: "a4" }), ["a4"]);
  });

  it("sorts by attention, newest and activity, each ending on the label", () => {
    const overdue = followUp({ accountId: "a3", dueAt: new Date(NOW.getTime() - 1) });
    assert.deepEqual(ids({}, [overdue]), ["a3", "a2", "a4", "a1"]);
    assert.deepEqual(ids({ sort: "newest" }), ["a3", "a2", "a1", "a4"]);
    assert.deepEqual(ids({ sort: "activity" }), ["a1", "a2", "a4", "a3"]);
    assert.deepEqual(ids({ sort: "name" }), ["a1", "a2", "a3", "a4"]);
  });

  it("carries the earliest follow-up and the count, and copies arrays", () => {
    const view = list({ query: "ada" }, [
      followUp({ accountId: "a1", followUpId: "late", dueAt: new Date(NOW.getTime() + 2 * DAY_MS) }),
      followUp({ accountId: "a1", followUpId: "early", dueAt: new Date(NOW.getTime() + DAY_MS) }),
    ]);
    const row = view.customers[0];
    assert.equal(row.followUpCount, 2);
    assert.equal(row.followUpDueAt, new Date(NOW.getTime() + DAY_MS).toISOString());
    assert.notEqual(row.emailAliases, accounts[0].emailAliases);
    assert.deepEqual(view.query, { query: "ada", commercial: "all", health: "all", sort: "attention" });
  });

  it("never uses the projection time as the sign-up time", () => {
    const view = buildCrmCustomerListView({
      accounts: [account({ authCreatedAt: null })],
      followUps: [],
      query: parseCustomerQuery({}),
      now: NOW,
    });
    assert.equal(view.customers[0].createdAt, null);
  });
});

describe("buildCrmCustomerDetailView", () => {
  const note = (overrides: Partial<CrmNoteSource>): CrmNoteSource => ({
    noteId: "n1",
    accountId: "acct-a",
    body: "Prefers email",
    createdAt: new Date(NOW.getTime() - DAY_MS),
    ...overrides,
  });

  it("shows the account's own notes newest first and its follow-ups soonest first", () => {
    const view = buildCrmCustomerDetailView({
      account: account({ stripeCustomerId: "cus_example", trialEndsAt: at(DAY_MS), lastSignedInAt: at(-DAY_MS) }),
      notes: [note({ noteId: "old" }), note({ noteId: "new", createdAt: NOW }), note({ noteId: "theirs", accountId: "other" })],
      followUps: [
        followUp({ followUpId: "second", dueAt: new Date(NOW.getTime() + 2 * DAY_MS) }),
        followUp({ followUpId: "first" }),
        followUp({ followUpId: "theirs", accountId: "other" }),
      ],
      now: NOW,
    });
    assert.deepEqual(view.notes.map((entry) => entry.noteId), ["new", "old"]);
    assert.deepEqual(view.followUps.map((entry) => entry.followUpId), ["first", "second"]);
    assert.equal(view.account.followUpCount, 2);
    assert.equal(view.account.stripeCustomerId, "cus_example");
    assert.equal(view.account.trialEndsAt, at(DAY_MS).toDate().toISOString());
    assert.equal(view.account.lastOpenedAt, at(-DAY_MS).toDate().toISOString());
  });
});

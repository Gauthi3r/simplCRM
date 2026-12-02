/**
 * The read store: strict, fail-closed reading of stored projections, the
 * account and record limits, day bounds taken from the configured timezone,
 * and the projection freshness count.
 *
 *   cd functions && npm run build && node --test lib/crm/store.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import {
  CRM_ACCOUNT_LIMIT,
  CRM_PENDING_FOLLOW_UP_LIMIT,
  createCrmReadStore,
  readCrmAccount,
  type CrmDocument,
  type CrmStoreDependencies,
} from "./store";

const DAY_MS = 86_400_000;
const NOW = new Date("2026-06-15T12:00:00.000Z");

function storedAccount(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    accountId: "ignored",
    currentEmail: "ada@example.com",
    emailAliases: ["ada@example.com"],
    displayName: "Ada Example",
    commercialState: "paying",
    commercialEndsAt: Timestamp.fromMillis(NOW.getTime() + 20 * DAY_MS),
    subscriptionActivatedAt: null,
    trialStartedAt: null,
    trialEndsAt: null,
    plan: { amount: 1900, currency: "usd", interval: "month", name: "Pro" },
    productHealth: "active",
    firstActivityAt: null,
    lastActivityAt: null,
    activityCount: 4,
    recentActivityCount: 2,
    authCreatedAt: Timestamp.fromMillis(NOW.getTime() - 40 * DAY_MS),
    lastSignedInAt: null,
    source: "newsletter",
    stripeCustomerId: "cus_example",
    projectedAt: Timestamp.fromMillis(NOW.getTime() - 3_600_000),
    projectionVersion: 1,
    ...overrides,
  };
}

function storedFollowUp(accountId: string, dueAt: Date, id = "fu-1"): CrmDocument {
  const created = Timestamp.fromMillis(NOW.getTime() - DAY_MS);
  return {
    id,
    data: {
      accountId,
      title: "Call back",
      reason: "Asked to talk next week",
      dueAt: Timestamp.fromDate(dueAt),
      createdAt: created,
      updatedAt: created,
      createdVia: "agent",
    },
  };
}

function fakeDependencies(overrides: Partial<CrmStoreDependencies> = {}): CrmStoreDependencies {
  return {
    listAccounts: async () => [{ id: "acct-a", data: storedAccount() }],
    getAccount: async (accountId) => (accountId === "acct-a" ? { id: "acct-a", data: storedAccount() } : null),
    listFollowUps: async () => [],
    listFollowUpsForAccount: async () => [],
    listNotes: async () => [],
    ...overrides,
  };
}

async function rejectsWith(promise: Promise<unknown>, code: string, pattern?: RegExp): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof HttpsError);
    assert.equal(error.code, code);
    if (pattern !== undefined) {
      assert.match(error.message, pattern);
    }
    return true;
  });
}

describe("readCrmAccount", () => {
  it("reads every field and lets the document id win over a stored accountId", () => {
    const account = readCrmAccount({ id: "acct-a", data: storedAccount() });
    assert.equal(account.accountId, "acct-a");
    assert.deepEqual(account.plan, { amount: 1900, currency: "usd", interval: "month", name: "Pro" });
    assert.equal(account.source, "newsletter");
    assert.equal(account.activityCount, 4);
  });

  it("reads an absent nullable field as null", () => {
    const data = storedAccount();
    delete data.plan;
    delete data.source;
    delete data.activityCount;
    const account = readCrmAccount({ id: "acct-a", data });
    assert.equal(account.plan, null);
    assert.equal(account.source, null);
    assert.equal(account.activityCount, null);
  });

  it("fails closed on a malformed field, naming the field and nothing else", () => {
    for (const [field, value] of [
      ["commercialState", "trial_ish"],
      ["productHealth", "sleepy"],
      ["projectedAt", "2026-06-15"],
      ["emailAliases", "ada@example.com"],
      ["plan", { amount: "19", currency: "usd", interval: "month", name: null }],
    ] as const) {
      assert.throws(
        () => readCrmAccount({ id: "acct-secret", data: storedAccount({ [field]: value }) }),
        (error: unknown) =>
          error instanceof HttpsError &&
          error.code === "internal" &&
          error.message.includes(field) &&
          !error.message.includes("acct-secret"),
      );
    }
  });
});

describe("createCrmReadStore", () => {
  it("refuses to answer past the account limit, rather than show a partial list", async () => {
    let asked = 0;
    const store = createCrmReadStore(
      fakeDependencies({
        listAccounts: async (limit) => {
          asked = limit;
          return Array.from({ length: limit }, (_, index) => ({ id: `acct-${index}`, data: storedAccount() }));
        },
      }),
      { timeZone: "UTC" },
    );
    await rejectsWith(store.today(NOW), "failed-precondition", /more than 2000 customer records/);
    assert.equal(asked, CRM_ACCOUNT_LIMIT + 1);
  });

  it("names the limit it hit and what to do, with no document path or id", async () => {
    const overAccounts = createCrmReadStore(
      fakeDependencies({
        listAccounts: async (limit) =>
          Array.from({ length: limit }, (_, index) => ({ id: `acct-${index}`, data: storedAccount() })),
      }),
      { timeZone: "UTC" },
    );
    const overFollowUps = createCrmReadStore(
      fakeDependencies({
        listFollowUps: async (limit) =>
          Array.from({ length: limit }, (_, index) => storedFollowUp("acct-a", NOW, `fu-${index}`)),
      }),
      { timeZone: "UTC" },
    );
    const cases: Array<[Promise<unknown>, RegExp, string]> = [
      [overAccounts.listCustomers({ query: {}, now: NOW }), /customer records/, "accounts"],
      [overFollowUps.today(NOW), /pending follow-ups.*Complete the follow-ups that are done/s, "follow_ups"],
    ];
    for (const [promise, pattern, kind] of cases) {
      await assert.rejects(promise, (error: unknown) => {
        assert.ok(error instanceof HttpsError);
        assert.equal(error.code, "failed-precondition");
        assert.match(error.message, pattern);
        assert.match(error.message, /docs\/architecture\.md/);
        // A collection name or a document id would be a path in all but name.
        assert.doesNotMatch(error.message, /crm[A-Z]|acct-|fu-\d/);
        assert.deepEqual(error.details, {
          limit: kind,
          max: kind === "accounts" ? CRM_ACCOUNT_LIMIT : CRM_PENDING_FOLLOW_UP_LIMIT,
        });
        return true;
      });
    }
  });

  it("takes today's end from the configured timezone", async () => {
    // 12:00 UTC is 08:00 in New York, whose day ends at 03:59:59.999 UTC
    // the next morning; in UTC the same follow-up would be tomorrow's.
    const dueAt = new Date("2026-06-16T02:00:00.000Z");
    const deps = fakeDependencies({ listFollowUps: async () => [storedFollowUp("acct-a", dueAt)] });
    const newYork = await createCrmReadStore(deps, { timeZone: "America/New_York" }).today(NOW);
    const utc = await createCrmReadStore(deps, { timeZone: "UTC" }).today(NOW);
    assert.deepEqual(newYork.today.map((item) => item.kind), ["follow_up"]);
    assert.deepEqual(utc.today.map((item) => item.kind), []);
  });

  it("validates the list query before any read, as invalid-argument", async () => {
    let reads = 0;
    const store = createCrmReadStore(
      fakeDependencies({
        listAccounts: async () => {
          reads += 1;
          return [];
        },
      }),
      { timeZone: "UTC" },
    );
    await rejectsWith(store.listCustomers({ query: { page: 2 }, now: NOW }), "invalid-argument", /page/);
    assert.equal(reads, 0);
  });

  it("answers not-found for a customer with no record", async () => {
    const store = createCrmReadStore(fakeDependencies(), { timeZone: "UTC" });
    await rejectsWith(store.getCustomer({ accountId: "nobody", now: NOW }), "not-found");
  });

  it("builds the detail from the account's own notes and follow-ups", async () => {
    const store = createCrmReadStore(
      fakeDependencies({
        listNotes: async () => [
          { id: "n1", data: { accountId: "acct-a", body: "Prefers email", createdAt: Timestamp.fromDate(NOW), createdByUid: "op" } },
        ],
        listFollowUpsForAccount: async () => [storedFollowUp("acct-a", new Date(NOW.getTime() + DAY_MS))],
      }),
      { timeZone: "UTC" },
    );
    const view = await store.getCustomer({ accountId: "acct-a", now: NOW });
    assert.equal(view.notes[0].body, "Prefers email");
    assert.equal(view.followUps[0].createdVia, "agent");
    assert.equal(view.account.plan?.name, "Pro");
  });

  it("fails closed on a follow-up with an unknown origin", async () => {
    const bad = storedFollowUp("acct-a", NOW);
    (bad.data as Record<string, unknown>).createdVia = "robot";
    const store = createCrmReadStore(fakeDependencies({ listFollowUps: async () => [bad] }), { timeZone: "UTC" });
    await rejectsWith(store.today(NOW), "internal", /followUp.createdVia/);
  });

  it("counts a record as stale only when strictly older than a day", async () => {
    const store = createCrmReadStore(
      fakeDependencies({
        listAccounts: async () => [
          { id: "fresh", data: storedAccount({ projectedAt: Timestamp.fromMillis(NOW.getTime() - DAY_MS) }) },
          { id: "stale", data: storedAccount({ projectedAt: Timestamp.fromMillis(NOW.getTime() - DAY_MS - 1) }) },
        ],
      }),
      { timeZone: "UTC" },
    );
    assert.deepEqual(await store.projectionStatus(NOW), {
      asOf: NOW.toISOString(),
      projectionCount: 2,
      staleProjectionCount: 1,
      latestProjectionAt: new Date(NOW.getTime() - DAY_MS).toISOString(),
    });
  });

  it("reports no latest refresh when there are no records", async () => {
    const store = createCrmReadStore(fakeDependencies({ listAccounts: async () => [] }), { timeZone: "UTC" });
    assert.equal((await store.projectionStatus(NOW)).latestProjectionAt, null);
  });
});

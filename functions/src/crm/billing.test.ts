/**
 * Commercial state from Stripe: the mapping case by case, the shaping of what
 * Stripe returns, and how a customer is tied to a user.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  collectStripeBilling,
  deriveBilling,
  readBillingRecord,
  readStripeCustomer,
  resolveCustomerUid,
  shapeBillingSubscription,
  stripeEventCustomerId,
  type BillingStripeClient,
  type BillingSubscription,
} from "./billing";

const DAY_MS = 86_400_000;
const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const PLAN = { amount: 2900, currency: "usd", interval: "month" as const, name: "Pro" };

function subscription(fields: Partial<BillingSubscription> = {}): BillingSubscription {
  return {
    id: "sub_1",
    status: "active",
    createdAt: T0,
    startedAt: T0,
    trialStartedAt: null,
    trialEndsAt: null,
    currentPeriodEndsAt: T0 + 30 * DAY_MS,
    endedAt: null,
    plan: PLAN,
    ...fields,
  };
}

function only(...subscriptions: BillingSubscription[]) {
  return deriveBilling({ customers: { cus_1: { subscriptions } } });
}

describe("deriveBilling", () => {
  it("is signup with no Stripe customer, or a customer with no subscription", () => {
    assert.equal(deriveBilling(null).commercialState, "signup");
    const bare = deriveBilling({ customers: { cus_1: { subscriptions: [] } } });
    assert.equal(bare.commercialState, "signup");
    assert.equal(bare.stripeCustomerId, "cus_1");
  });

  it("maps active to paying, ending at the period end", () => {
    const billing = only(subscription());
    assert.equal(billing.commercialState, "paying");
    assert.equal(billing.commercialEndsAt?.getTime(), T0 + 30 * DAY_MS);
    assert.deepEqual(billing.plan, PLAN);
    assert.equal(billing.subscriptionActivatedAt?.getTime(), T0);
  });

  it("maps trialing to trial, ending at the trial end, not yet activated", () => {
    const billing = only(
      subscription({ status: "trialing", trialStartedAt: T0, trialEndsAt: T0 + 14 * DAY_MS }),
    );
    assert.equal(billing.commercialState, "trial");
    assert.equal(billing.commercialEndsAt?.getTime(), T0 + 14 * DAY_MS);
    assert.equal(billing.trialStartedAt?.getTime(), T0);
    assert.equal(billing.subscriptionActivatedAt, null);
  });

  it("maps past_due and unpaid to grace_period", () => {
    assert.equal(only(subscription({ status: "past_due" })).commercialState, "grace_period");
    assert.equal(only(subscription({ status: "unpaid" })).commercialState, "grace_period");
  });

  it("maps canceled and paused to lapsed, with no plan", () => {
    const canceled = only(subscription({ status: "canceled", endedAt: T0 + 60 * DAY_MS }));
    assert.equal(canceled.commercialState, "lapsed");
    assert.equal(canceled.plan, null);
    assert.equal(canceled.subscriptionActivatedAt?.getTime(), T0);
    assert.equal(only(subscription({ status: "paused" })).commercialState, "lapsed");
  });

  it("treats a first payment that never went through as signup", () => {
    assert.equal(only(subscription({ status: "incomplete_expired" })).commercialState, "signup");
  });

  it("lets a live subscription beat an ended one, whatever the order", () => {
    const ended = subscription({ id: "sub_old", status: "canceled", createdAt: T0 + 90 * DAY_MS, endedAt: T0 + 95 * DAY_MS });
    const live = subscription({ id: "sub_new", status: "active", createdAt: T0 });
    assert.equal(only(ended, live).commercialState, "paying");
    assert.equal(only(live, ended).commercialState, "paying");
  });

  it("dates the first paid period from the trial's end, and ignores a trial canceled before it ended", () => {
    const trialThenPaid = subscription({ trialStartedAt: T0, trialEndsAt: T0 + 14 * DAY_MS });
    assert.equal(only(trialThenPaid).subscriptionActivatedAt?.getTime(), T0 + 14 * DAY_MS);
    const abandonedTrial = subscription({
      status: "canceled",
      trialStartedAt: T0,
      trialEndsAt: T0 + 14 * DAY_MS,
      endedAt: T0 + 3 * DAY_MS,
    });
    const billing = only(abandonedTrial);
    assert.equal(billing.commercialState, "lapsed");
    assert.equal(billing.subscriptionActivatedAt, null);
    assert.equal(billing.trialEndsAt?.getTime(), T0 + 14 * DAY_MS);
  });

  it("names the customer of the subscription it chose", () => {
    const billing = deriveBilling({
      customers: {
        cus_a: { subscriptions: [subscription({ status: "canceled" })] },
        cus_b: { subscriptions: [subscription({ id: "sub_2", status: "active" })] },
      },
    });
    assert.equal(billing.stripeCustomerId, "cus_b");
  });
});

describe("readBillingRecord", () => {
  it("reads what was stored and drops what is malformed", () => {
    const record = readBillingRecord({
      customers: {
        cus_1: { subscriptions: [subscription(), { id: 3 }, "junk"] },
        cus_2: { subscriptions: "not a list" },
      },
    });
    assert.deepEqual(Object.keys(record?.customers ?? {}), ["cus_1"]);
    assert.equal(record?.customers.cus_1.subscriptions.length, 1);
    assert.equal(readBillingRecord({}), null);
    assert.equal(readBillingRecord(undefined), null);
  });
});

describe("shapeBillingSubscription", () => {
  it("reads seconds as milliseconds and the period end from the item when the subscription has none", () => {
    const shaped = shapeBillingSubscription(
      {
        id: "sub_9",
        status: "active",
        created: 1_767_225_600,
        start_date: 1_767_225_600,
        trial_start: null,
        trial_end: null,
        ended_at: null,
        items: {
          data: [
            {
              quantity: 3,
              current_period_end: 1_769_904_000,
              price: { unit_amount: 1000, currency: "EUR", recurring: { interval: "month" }, product: "prod_1", nickname: "Seat" },
            },
          ],
        },
      },
      new Map([["prod_1", "Team plan"]]),
    );
    assert.equal(shaped?.createdAt, 1_767_225_600_000);
    assert.equal(shaped?.currentPeriodEndsAt, 1_769_904_000_000);
    assert.deepEqual(shaped?.plan, { amount: 3000, currency: "eur", interval: "month", name: "Team plan" });
  });

  it("falls back to the price nickname, and gives no plan for a price with no flat amount", () => {
    const nickname = shapeBillingSubscription(
      { id: "s", status: "active", items: { data: [{ price: { unit_amount: 500, currency: "usd", recurring: { interval: "year" }, nickname: "Yearly" } }] } },
      new Map(),
    );
    assert.equal(nickname?.plan?.name, "Yearly");
    const tiered = shapeBillingSubscription(
      { id: "s", status: "active", items: { data: [{ price: { unit_amount: null, currency: "usd", recurring: { interval: "month" } } }] } },
      new Map(),
    );
    assert.equal(tiered?.plan, null);
    assert.equal(shapeBillingSubscription({ status: "active" }, new Map()), null);
  });
});

describe("resolveCustomerUid", () => {
  const noEmail = async () => null;

  it("matches by the customer's metadata, then a subscription's", async () => {
    const match = { match: "metadata" as const, metadataKey: "firebaseUid" };
    assert.equal(
      await resolveCustomerUid({ customer: { metadata: { firebaseUid: "u1" } }, subscriptions: [], match, uidForEmail: noEmail }),
      "u1",
    );
    assert.equal(
      await resolveCustomerUid({
        customer: { metadata: {} },
        subscriptions: [{ metadata: {} }, { metadata: { firebaseUid: " u2 " } }],
        match,
        uidForEmail: noEmail,
      }),
      "u2",
    );
  });

  it("refuses a metadata value that could not be a document id", async () => {
    const match = { match: "metadata" as const, metadataKey: "firebaseUid" };
    assert.equal(
      await resolveCustomerUid({ customer: { metadata: { firebaseUid: "a/b" } }, subscriptions: [], match, uidForEmail: noEmail }),
      null,
    );
  });

  it("matches by the customer's address, normalised", async () => {
    const asked: string[] = [];
    const uid = await resolveCustomerUid({
      customer: { email: " Ada@Example.com " },
      subscriptions: [],
      match: { match: "email", metadataKey: "firebaseUid" },
      uidForEmail: async (email) => {
        asked.push(email);
        return "u3";
      },
    });
    assert.equal(uid, "u3");
    assert.deepEqual(asked, ["ada@example.com"]);
  });
});

describe("collectStripeBilling", () => {
  it("pages through Stripe, groups subscriptions by user and counts the unmatched", async () => {
    const page = (data: unknown[], hasMore = false) => Promise.resolve({ data, has_more: hasMore });
    const customerPages: Array<string | undefined> = [];
    const stripe: BillingStripeClient = {
      customers: {
        list: (params) => {
          customerPages.push(params.starting_after);
          return params.starting_after === undefined
            ? page([{ id: "cus_1", metadata: { firebaseUid: "u1" } }], true)
            : page([{ id: "cus_2", metadata: {} }, { id: "cus_3", deleted: true }]);
        },
        retrieve: () => Promise.resolve({}),
      },
      subscriptions: {
        list: () =>
          page([
            { id: "sub_1", status: "active", customer: "cus_1", items: { data: [] } },
            { id: "sub_2", status: "trialing", customer: { id: "cus_2" }, items: { data: [] } },
          ]),
      },
      products: { list: () => page([{ id: "prod_1", name: "Pro" }]) },
    };
    const { byUid, result } = await collectStripeBilling({
      stripe,
      match: { match: "metadata", metadataKey: "firebaseUid" },
      uidForEmail: async () => null,
      userExists: async () => true,
    });
    assert.deepEqual(customerPages, [undefined, "cus_1"]);
    assert.deepEqual([...byUid.keys()], ["u1"]);
    assert.equal(byUid.get("u1")?.customers.cus_1.subscriptions[0].id, "sub_1");
    assert.deepEqual(result, { customers: 3, matchedUsers: 1, unmatchedCustomers: 1, customersWithoutUser: 0 });
  });

  it("keeps no copy for a uid Firebase Auth does not have, so an erased user stays erased", async () => {
    const page = (data: unknown[]) => Promise.resolve({ data, has_more: false });
    const stripe: BillingStripeClient = {
      customers: {
        list: () =>
          page([
            { id: "cus_live", metadata: { firebaseUid: "live" } },
            { id: "cus_gone", metadata: { firebaseUid: "erased" } },
          ]),
        retrieve: () => Promise.resolve({}),
      },
      subscriptions: { list: () => page([]) },
      products: { list: () => page([]) },
    };
    const { byUid, result } = await collectStripeBilling({
      stripe,
      match: { match: "metadata", metadataKey: "firebaseUid" },
      uidForEmail: async () => null,
      userExists: async (uid) => uid === "live",
    });
    assert.deepEqual([...byUid.keys()], ["live"]);
    assert.equal(result.customersWithoutUser, 1);
  });
});

describe("readStripeCustomer", () => {
  function oneCustomer(metadata: Record<string, string>, deleted = false): BillingStripeClient {
    const page = (data: unknown[]) => Promise.resolve({ data, has_more: false });
    return {
      customers: {
        list: () => page([]),
        retrieve: () => Promise.resolve({ id: "cus_1", metadata, ...(deleted ? { deleted: true } : {}) }),
      },
      subscriptions: { list: () => page([{ id: "sub_1", status: "past_due", customer: "cus_1", items: { data: [] } }]) },
      products: { list: () => page([]) },
    };
  }
  const match = { match: "metadata", metadataKey: "firebaseUid" } as const;

  it("reads the customer's subscriptions for a user Auth has", async () => {
    const read = await readStripeCustomer({
      stripe: oneCustomer({ firebaseUid: "u1" }),
      match,
      customerId: "cus_1",
      uidForEmail: async () => null,
      userExists: async () => true,
    });
    assert.equal(read?.uid, "u1");
    assert.deepEqual(read?.subscriptions.map((subscription) => subscription.status), ["past_due"]);
  });

  it("stores nothing for a deleted user, a deleted customer or an unmatched one", async () => {
    const base = { match, customerId: "cus_1", uidForEmail: async () => null };
    assert.equal(
      await readStripeCustomer({ ...base, stripe: oneCustomer({ firebaseUid: "gone" }), userExists: async () => false }),
      null,
    );
    assert.equal(
      await readStripeCustomer({ ...base, stripe: oneCustomer({ firebaseUid: "u1" }, true), userExists: async () => true }),
      null,
    );
    assert.equal(await readStripeCustomer({ ...base, stripe: oneCustomer({}), userExists: async () => true }), null);
  });
});

describe("stripeEventCustomerId", () => {
  it("names the customer for subscription events and failed payments only", () => {
    const event = (type: string, customer: unknown) => ({ type, data: { object: { customer } } });
    assert.equal(stripeEventCustomerId(event("customer.subscription.updated", "cus_1")), "cus_1");
    assert.equal(stripeEventCustomerId(event("invoice.payment_failed", { id: "cus_2" })), "cus_2");
    assert.equal(stripeEventCustomerId(event("invoice.paid", "cus_1")), null);
    assert.equal(stripeEventCustomerId(event("customer.subscription.created", null)), null);
    assert.equal(stripeEventCustomerId({}), null);
  });
});

/**
 * The operator gate on `crmPortalApi`, with real ID tokens from the Auth
 * emulator and the callable protocol the web app speaks.
 *
 * Signed out is `unauthenticated`. Every signed-in caller who fails the gate,
 * whichever check they fail, gets one identical `permission-denied` answer,
 * and none of them gets past it to the request parser. A verified operator
 * with the `crmAdmin` claim is served.
 *
 *   cd functions && npm run test:e2e
 */

import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import type { CrmCustomerListView, CrmSessionView, CrmTodayView } from "../crm/api-types";
import {
  callPortal,
  createCustomer,
  ensureOperator,
  portal,
  signIn,
  skipUnlessEmulated,
  upsertUser,
  waitFor,
  connect,
  LISTED_EMAIL,
  OPERATOR_EMAIL,
} from "./harness";

const PERMISSION_DENIED = {
  status: 403,
  error: { status: "PERMISSION_DENIED", message: "This account is not allowed to use the CRM." },
};

describe("crmPortalApi lets in only a verified operator with the claim", { skip: skipUnlessEmulated }, () => {
  let customerUid = "";
  let customerEmail = "";

  before(async () => {
    const customer = await createCustomer("portal", "Grace Example");
    customerUid = customer.uid;
    customerEmail = customer.email ?? "";
    const { db } = await connect();
    await waitFor("the customer's record", async () =>
      (await db.doc(`crmAccounts/${customerUid}`).get()).exists ? true : undefined,
    );
  });

  it("refuses a signed-out caller before reading the request", async () => {
    for (const data of [{ operation: "session" }, { operation: "no-such-operation" }, "not even an object"]) {
      const outcome = await callPortal(data);
      assert.equal(outcome.status, 401, JSON.stringify(data));
      assert.deepEqual(outcome.error, { status: "UNAUTHENTICATED", message: "Sign in to use the CRM." });
    }
  });

  it("gives every signed-in non-operator the same refusal, whichever check fails", async () => {
    const callers: Array<{ why: string; token: () => Promise<string> }> = [
      { why: "a customer, not on the list", token: () => signIn(customerEmail) },
      {
        why: "a customer carrying the claim, not on the list",
        token: async () => {
          const { auth } = await connect();
          await auth.setCustomUserClaims(customerUid, { crmAdmin: true });
          return signIn(customerEmail);
        },
      },
      {
        why: "listed and verified, without the claim",
        token: async () => {
          await upsertUser(LISTED_EMAIL, { emailVerified: true, claims: null });
          return signIn(LISTED_EMAIL);
        },
      },
      {
        why: "listed and verified, with the claim as a string",
        token: async () => {
          await upsertUser(LISTED_EMAIL, { emailVerified: true, claims: { crmAdmin: "true" } });
          return signIn(LISTED_EMAIL);
        },
      },
      {
        why: "listed with the claim, email not verified",
        token: async () => {
          await upsertUser(LISTED_EMAIL, { emailVerified: false, claims: { crmAdmin: true } });
          return signIn(LISTED_EMAIL);
        },
      },
    ];
    for (const caller of callers) {
      const token = await caller.token();
      for (const data of [{ operation: "session" }, { operation: "listCustomers" }, { operation: "no-such-operation" }]) {
        const outcome = await callPortal(data, token);
        assert.deepEqual(
          { status: outcome.status, error: outcome.error },
          PERMISSION_DENIED,
          `${caller.why}, ${JSON.stringify(data)}`,
        );
      }
    }
    const { auth } = await connect();
    await auth.setCustomUserClaims(customerUid, null);
  });

  it("serves session, today and listCustomers to a verified operator with the claim", async () => {
    const operator = await ensureOperator();
    const token = await signIn(OPERATOR_EMAIL);

    const session = await portal<CrmSessionView>({ operation: "session" }, token);
    assert.deepEqual(session, {
      signedIn: true,
      uid: operator.uid,
      email: OPERATOR_EMAIL,
      displayName: null,
      timeZone: "UTC",
    });

    const today = await portal<CrmTodayView>({ operation: "today" }, token);
    assert.ok(Array.isArray(today.needsYou) && Array.isArray(today.today));
    assert.ok(
      today.recent.some((item) => item.accountId === customerUid && item.kind === "new_signup"),
      "today lists the new sign-up",
    );

    const list = await portal<CrmCustomerListView>({ operation: "listCustomers" }, token);
    const customer = list.customers.find((entry) => entry.accountId === customerUid);
    assert.ok(customer, "the customer is listed");
    assert.equal(customer.currentEmail, customerEmail);
    // Operators sign in through the same Auth and are never customers.
    assert.ok(list.customers.every((entry) => entry.currentEmail !== OPERATOR_EMAIL));
    assert.ok(list.customers.every((entry) => entry.accountId !== operator.uid));
  });

  it("still validates the request once the gate is passed", async () => {
    const token = await signIn(OPERATOR_EMAIL);
    const outcome = await callPortal({ operation: "session", extra: true }, token);
    assert.equal(outcome.status, 400);
    assert.equal(outcome.error?.status, "INVALID_ARGUMENT");
  });
});

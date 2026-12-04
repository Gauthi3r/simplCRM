/**
 * A customer's life in the emulated project, through the triggers the
 * deployment shell defines: an Auth sign-up builds the record, a profile write
 * and an activity document update it, and deleting the Auth user erases every
 * CRM document about them.
 *
 *   cd functions && npm run test:e2e
 */

import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { Timestamp } from "firebase-admin/firestore";

import {
  connect,
  createCustomer,
  ensureOperator,
  portal,
  signIn,
  skipUnlessEmulated,
  waitFor,
  OPERATOR_EMAIL,
} from "./harness";

type Fields = Record<string, unknown>;

describe("a customer's record follows Auth and their activity", { skip: skipUnlessEmulated }, () => {
  let uid = "";
  let operatorToken = "";

  async function record(): Promise<Fields | undefined> {
    const { db } = await connect();
    const snapshot = await db.doc(`crmAccounts/${uid}`).get();
    return snapshot.exists ? (snapshot.data() as Fields) : undefined;
  }

  async function recordWhere(description: string, holds: (fields: Fields) => boolean): Promise<Fields> {
    return waitFor(description, async () => {
      const fields = await record();
      return fields !== undefined && holds(fields) ? fields : undefined;
    });
  }

  before(async () => {
    await ensureOperator();
    operatorToken = await signIn(OPERATOR_EMAIL);
  });

  it("builds a record when an Auth user signs up", async () => {
    uid = (await createCustomer("lifecycle", "Ada Example")).uid;

    const fields = await recordWhere("the sign-up trigger to build the record", () => true);
    assert.equal(fields.accountId, uid);
    assert.equal(fields.displayName, "Ada Example");
    assert.equal(fields.commercialState, "signup");
    // An activity source is configured, so "no activity yet" is zero, not null.
    assert.equal(fields.productHealth, "never_active");
    assert.equal(fields.activityCount, 0);
    assert.equal(fields.lastActivityAt, null);
  });

  it("refreshes the record when the profile document changes", async () => {
    const { db } = await connect();
    await db.doc(`users/${uid}`).set({ displayName: "Ada Lovelace Example", source: "newsletter" });

    const fields = await recordWhere("the profile trigger to refresh the record", (data) => data.source === "newsletter");
    assert.equal(fields.displayName, "Ada Lovelace Example");
  });

  it("counts a new activity document and moves health to active", async () => {
    const { db } = await connect();
    await db.collection("e2eActivity").add({ uid, occurredAt: Timestamp.now(), kind: "opened_report" });

    const fields = await recordWhere("the activity trigger to count it", (data) => data.activityCount === 1);
    assert.equal(fields.productHealth, "active");
    assert.equal(fields.recentActivityCount, 1);
    assert.ok(fields.lastActivityAt instanceof Timestamp);
  });

  it("serves the record to the operator", async () => {
    const detail = await portal<{ account: Fields }>({ operation: "getCustomer", accountId: uid }, operatorToken);
    assert.equal(detail.account.accountId, uid);
    assert.equal(detail.account.productHealth, "active");
    assert.equal(detail.account.activityCount, 1);
  });

  it("erases the record, notes and follow-ups when the Auth user is deleted", async () => {
    const { auth, db } = await connect();
    await portal({ operation: "createNote", accountId: uid, body: "Asked about the annual plan." }, operatorToken);
    await portal(
      {
        operation: "addFollowUp",
        accountId: uid,
        title: "Send the annual plan",
        reason: "They asked on a call.",
        dueAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
      operatorToken,
    );
    const owned = async () =>
      (await db.collection("crmNotes").where("accountId", "==", uid).get()).size +
      (await db.collection("crmFollowUps").where("accountId", "==", uid).get()).size;
    assert.equal(await owned(), 2);

    await auth.deleteUser(uid);

    await waitFor("the delete trigger to erase the record", async () => ((await record()) === undefined ? true : undefined));
    await waitFor("the notes and follow-ups to be erased", async () => ((await owned()) === 0 ? true : undefined));
    const list = await portal<unknown>({ operation: "listCustomers" }, operatorToken);
    assert.ok(!JSON.stringify(list).includes(uid));
  });
});

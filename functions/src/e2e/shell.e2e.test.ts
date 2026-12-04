/**
 * The deployment shell as the Functions runtime loads it: every function
 * `../index` defines for this configuration is there, and the daily refresh
 * runs end to end on the emulated project.
 *
 * Both lean on the Functions emulator's own routes, which are not a public
 * API: its 404 for an unknown function lists the functions it loaded, and its
 * event route runs a scheduled function on demand. If an emulator release
 * moves them, this file is where it shows.
 *
 *   cd functions && npm run test:e2e
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EMULATOR_TEST_PROJECT } from "../emulator-config";
import { connect, createCustomer, skipUnlessEmulated, waitFor, REGION } from "./harness";

/** What `../index` deploys with the emulator test configuration (Stripe and the wake-up off). */
const EXPECTED_FUNCTIONS = [
  "crmPortalApi",
  "crmMcp",
  "crmOnUserCreated",
  "crmOnUserDeleted",
  "crmOnProfileWritten",
  "crmActivity-e2eActivity",
  "crmDailyRefresh",
];
const ABSENT_FUNCTIONS = ["crmWakeUp", "crmStripeWebhook"];

/** The emulator's trigger keys, from the 404 it gives for a function that does not exist. */
async function loadedTriggerKeys(): Promise<string[]> {
  const { functionsUrl } = await connect();
  const response = await fetch(`${functionsUrl}/simplcrmE2eNoSuchFunction`);
  assert.equal(response.status, 404);
  const text = await response.text();
  const listed = /valid functions are: (.*)$/s.exec(text);
  assert.ok(listed, `unexpected 404 from the Functions emulator: ${text.slice(0, 200)}`);
  return listed[1].split(",").map((key) => key.trim());
}

/** The key of one function, `<region>-<name>` with an optional generation suffix. */
function keyOf(keys: readonly string[], name: string): string | undefined {
  const prefix = `${REGION}-${name}`;
  return keys.find((key) => key === prefix || new RegExp(`^${prefix.replace(/-/g, "\\-")}-\\d+$`).test(key));
}

describe("the deployment shell loads and its scheduled refresh runs", { skip: skipUnlessEmulated }, () => {
  it("defines every function the configuration calls for, and no other", async () => {
    const keys = await loadedTriggerKeys();
    for (const name of EXPECTED_FUNCTIONS) {
      assert.ok(keyOf(keys, name), `${name} is loaded (${keys.join(", ")})`);
    }
    for (const name of ABSENT_FUNCTIONS) {
      assert.equal(keyOf(keys, name), undefined, `${name} is not loaded`);
    }
  });

  it("runs the daily refresh: rebuilds records and records the day's counts", async () => {
    const { db, functionsRoot } = await connect();
    const customer = await createCustomer("refresh", "Mary Example");
    await waitFor("the customer's record", async () =>
      (await db.doc(`crmAccounts/${customer.uid}`).get()).exists ? true : undefined,
    );
    // A record the rebuild must repair: the trigger's copy, edited by hand.
    await db.doc(`crmAccounts/${customer.uid}`).update({ displayName: "Edited by hand" });

    const key = keyOf(await loadedTriggerKeys(), "crmDailyRefresh");
    assert.ok(key);
    const date = new Date().toISOString().slice(0, 10);
    const response = await fetch(`${functionsRoot}/functions/projects/${EMULATOR_TEST_PROJECT}/triggers/${key}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.ok(response.status < 300, `the refresh answered ${response.status}: ${await response.text()}`);

    const stats = await waitFor("the day's counts", async () => {
      const snapshot = await db.doc(`crmDailyStats/${date}`).get();
      return snapshot.exists ? (snapshot.data() as Record<string, unknown>) : undefined;
    });
    assert.ok(typeof stats.accounts === "number" && stats.accounts >= 1, JSON.stringify(stats));
    const rebuilt = (await db.doc(`crmAccounts/${customer.uid}`).get()).data();
    assert.equal(rebuilt?.displayName, "Mary Example");
  });
});

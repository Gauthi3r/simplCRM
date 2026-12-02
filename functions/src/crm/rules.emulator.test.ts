/**
 * Firestore rules for SimplCRM's collections, against the emulator.
 *
 * `firestore.rules.example` is the block a builder merges into their own
 * rules. These tests load it and prove that no signed-in or signed-out client
 * can read or write any `crm*` collection: the callable is the only door. A
 * unit test cannot check this, because it lives in the rules language.
 *
 * Skipped unless the Firestore emulator is running, so `npm test` stays
 * useful without one, and refused against any project but the demo one:
 *
 *   cd functions && npm run test:emulator
 */

import { after, before, describe, it } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc } from "firebase/firestore";

/** `demo-` guarantees the emulator never reaches a real backend. */
const PROJECT_ID = "demo-simplcrm";

const CRM_COLLECTIONS = [
  "crmAccounts",
  "crmBilling",
  "crmNotes",
  "crmFollowUps",
  "crmStats",
  "crmDailyStats",
  "crmWakeUps",
  "crmMcpClients",
  "crmMcpAuthRequests",
  "crmMcpGrants",
  "crmMcpTokens",
];

/** The rules file, from `functions/` (how the npm script runs) or the repository root. */
function rulesPath(): string {
  const candidates = [
    resolve(process.cwd(), "../firestore.rules.example"),
    resolve(process.cwd(), "firestore.rules.example"),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error(`Could not find firestore.rules.example. Looked in: ${candidates.join(", ")}`);
  }
  return found;
}

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

describe("SimplCRM collections are server-only", { skip: emulatorHost ? false : "needs the Firestore emulator" }, () => {
  let testEnv: RulesTestEnvironment;

  before(async () => {
    const configuredProject = process.env.GCLOUD_PROJECT ?? PROJECT_ID;
    if (configuredProject !== PROJECT_ID) {
      throw new Error(`Refusing to run rules tests against "${configuredProject}". Only "${PROJECT_ID}" is allowed.`);
    }
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules: readFileSync(rulesPath(), "utf8") },
    });
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      for (const collection of CRM_COLLECTIONS) {
        await setDoc(doc(context.firestore(), `${collection}/existing`), { accountId: "user-1" });
      }
    });
  });

  after(async () => {
    await testEnv?.cleanup();
  });

  for (const collection of CRM_COLLECTIONS) {
    it(`denies every client access to ${collection}`, async () => {
      const operator = testEnv
        .authenticatedContext("user-1", { email: "ops@example.com", email_verified: true, crmAdmin: true })
        .firestore();
      const anonymous = testEnv.unauthenticatedContext().firestore();
      for (const db of [operator, anonymous]) {
        await assertFails(getDoc(doc(db, `${collection}/existing`)));
        await assertFails(setDoc(doc(db, `${collection}/new`), { accountId: "user-1" }));
        await assertFails(setDoc(doc(db, `${collection}/existing/nested/child`), { any: true }));
      }
    });
  }
});

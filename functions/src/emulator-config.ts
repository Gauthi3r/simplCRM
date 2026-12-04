/**
 * The configuration the end-to-end suite runs with, and the one rule for when
 * it replaces `./config`.
 *
 * The end-to-end suite (`./e2e`) loads the real deployment shell, `./index`,
 * in the Firebase Functions emulator. `./index` refuses to load while
 * `./config` holds the example values, which is right for a deploy and leaves
 * a test nothing to load. So this module carries a complete configuration of
 * its own, used only when both of these hold:
 *
 * - `FUNCTIONS_EMULATOR` is `"true"`, which the Functions emulator sets and a
 *   deployed function never has;
 * - the project id (`GCLOUD_PROJECT`) is exactly `demo-simplcrm-e2e`. A
 *   `demo-` project cannot exist in Google Cloud, so no deploy can carry it,
 *   and a builder who emulates their own project keeps their own config.
 *
 * The selector is the project id rather than a variable of its own because
 * the emulator discovers functions in a process that receives only its own
 * variables and the project's `.env` files, not the shell's environment.
 * Anywhere else `selectConfig` returns `./config` untouched, and `./index`
 * checks it exactly as before.
 */

import type { SimplCrmConfig } from "./config";

/** The emulator project the end-to-end suite runs in (`npm run test:e2e`). */
export const EMULATOR_TEST_PROJECT = "demo-simplcrm-e2e";

/**
 * Where the suite serves the web app's origin: a local stand-in for Hosting
 * that applies the rewrites in `firebase.json` (`./e2e/harness`).
 */
export const EMULATOR_TEST_ORIGIN = "http://127.0.0.1:5055";

/** Invented values, on example.com, that exercise every trigger the shell defines. */
export const EMULATOR_TEST_CONFIG: SimplCrmConfig = {
  // The second address is on the list without being a working operator: the
  // suite uses it to prove the claim and the verified email are both needed.
  operatorEmails: ["operator@example.com", "listed@example.com"],
  region: "us-central1",
  timeZone: "UTC",
  currency: "usd",
  users: {
    collection: "users",
    fields: { email: "email", displayName: "displayName", createdAt: "createdAt", source: "source" },
  },
  activity: [{ collection: "e2eActivity", userIdField: "uid", timestampField: "occurredAt" }],
  // Off, so nothing reaches Stripe and no secret is declared.
  stripe: { enabled: false, match: "metadata", metadataKey: "firebaseUid", webhook: false },
  health: { activeThroughDays: 7, quietThroughDays: 13 },
  refreshSchedule: "0 5 * * *",
  // Off, so nothing is posted anywhere and no secret is declared.
  wakeUp: { enabled: false, schedule: "0 9 * * *", sendKey: true },
  mcp: {
    origin: EMULATOR_TEST_ORIGIN,
    serverName: "simplcrm",
    serverTitle: "SimplCRM",
    productDescription: "An invented product used by the end-to-end suite.",
    extraRedirectUris: [],
  },
};

export type ConfigSelection = {
  config: SimplCrmConfig;
  /** True only when the emulator test configuration was selected. */
  emulatorTest: boolean;
};

/** `./config`, unless this is the end-to-end suite's emulator project. */
export function selectConfig(
  shipped: SimplCrmConfig,
  env: Readonly<Record<string, string | undefined>>,
): ConfigSelection {
  if (env.FUNCTIONS_EMULATOR === "true" && env.GCLOUD_PROJECT === EMULATOR_TEST_PROJECT) {
    return { config: EMULATOR_TEST_CONFIG, emulatorTest: true };
  }
  return { config: shipped, emulatorTest: false };
}

/**
 * The end-to-end suite's configuration replaces `./config` only inside the
 * Functions emulator, in its own demo project. Everywhere else, including a
 * deploy that happens to carry either variable, the shipped configuration and
 * its guard stay in charge.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { config, configProblems } from "./config";
import { EMULATOR_TEST_CONFIG, EMULATOR_TEST_PROJECT, selectConfig } from "./emulator-config";

describe("selectConfig", () => {
  it("selects the test configuration inside the emulator, in the test project", () => {
    const selection = selectConfig(config, { FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: EMULATOR_TEST_PROJECT });
    assert.equal(selection.config, EMULATOR_TEST_CONFIG);
    assert.equal(selection.emulatorTest, true);
  });

  it("ignores the test project outside the emulator", () => {
    for (const FUNCTIONS_EMULATOR of [undefined, "", "false", "1", "TRUE"]) {
      const selection = selectConfig(config, { FUNCTIONS_EMULATOR, GCLOUD_PROJECT: EMULATOR_TEST_PROJECT });
      assert.equal(selection.config, config, String(FUNCTIONS_EMULATOR));
      assert.equal(selection.emulatorTest, false);
    }
  });

  it("ignores the emulator in any other project, demo or real", () => {
    for (const GCLOUD_PROJECT of [undefined, "", "my-product", "demo-simplcrm", "demo-simplcrm-e2e-2", "x-demo-simplcrm-e2e"]) {
      const selection = selectConfig(config, { FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT });
      assert.equal(selection.config, config, String(GCLOUD_PROJECT));
      assert.equal(selection.emulatorTest, false);
    }
  });

  it("names a demo project, which cannot exist in Google Cloud", () => {
    assert.match(EMULATOR_TEST_PROJECT, /^demo-/);
  });
});

describe("the emulator test configuration", () => {
  it("passes the check with its loopback origin allowed, and only then", () => {
    assert.deepEqual(configProblems(EMULATOR_TEST_CONFIG, { allowLoopbackOrigin: true }), []);
    const problems = configProblems(EMULATOR_TEST_CONFIG);
    assert.equal(problems.length, 1);
    assert.ok(problems[0].includes("mcp.origin"));
  });

  it("keeps Stripe and the wake-up off, so the suite needs no secret and reaches no network", () => {
    assert.equal(EMULATOR_TEST_CONFIG.stripe.enabled, false);
    assert.equal(EMULATOR_TEST_CONFIG.stripe.webhook, false);
    assert.equal(EMULATOR_TEST_CONFIG.wakeUp.enabled, false);
  });

  it("configures an activity source and a profile collection, so every trigger is defined", () => {
    assert.ok(EMULATOR_TEST_CONFIG.activity.length > 0);
    assert.notEqual(EMULATOR_TEST_CONFIG.users.collection, null);
  });
});

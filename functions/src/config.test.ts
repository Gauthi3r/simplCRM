/**
 * The configuration check `./index` runs before it loads. The example
 * values the repository ships with must fail it, so a deploy that skipped
 * `config.ts` stops early, and a filled-in configuration must pass it.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { config, configProblems, type SimplCrmConfig } from "./config";

function filledIn(overrides: Partial<SimplCrmConfig> = {}): SimplCrmConfig {
  return {
    ...config,
    operatorEmails: ["founder@example.org"],
    timeZone: "Europe/Paris",
    currency: "eur",
    activity: [{ collection: "orders", userIdField: "uid", timestampField: "createdAt" }],
    stripe: { enabled: true, match: "metadata", metadataKey: "firebaseUid", webhook: false },
    mcp: { ...config.mcp, origin: "https://crm.example.org" },
    ...overrides,
  };
}

describe("configProblems", () => {
  it("refuses the example values the repository ships with, naming what to change", () => {
    const problems = configProblems(
      filledIn({ operatorEmails: ["you@example.com"], mcp: { ...config.mcp, origin: "https://crm.example.com" } }),
    );
    assert.equal(problems.length, 2);
    assert.ok(problems.some((problem) => problem.includes("operatorEmails")));
    assert.ok(problems.some((problem) => problem.includes("mcp.origin")));
  });

  it("accepts a filled-in configuration", () => {
    assert.deepEqual(configProblems(filledIn()), []);
  });

  it("refuses an empty operator list and a malformed address", () => {
    assert.equal(configProblems(filledIn({ operatorEmails: [] })).length, 1);
    assert.equal(configProblems(filledIn({ operatorEmails: ["not an address"] })).length, 1);
  });

  it("refuses an unknown timezone and a malformed currency", () => {
    assert.equal(configProblems(filledIn({ timeZone: "Mars/Olympus" })).length, 1);
    assert.equal(configProblems(filledIn({ currency: "EUR" })).length, 1);
  });

  it("needs a trigger path for a collection-group source, ending in that collection", () => {
    const group = { collection: "messages", collectionGroup: true, userIdField: "authorId", timestampField: "sentAt" };
    assert.equal(configProblems(filledIn({ activity: [group] })).length, 1);
    assert.deepEqual(
      configProblems(filledIn({ activity: [{ ...group, triggerDocument: "projects/{projectId}/messages/{messageId}" }] })),
      [],
    );
    assert.equal(
      configProblems(filledIn({ activity: [{ ...group, triggerDocument: "projects/{projectId}/notes/{noteId}" }] })).length,
      1,
    );
  });

  it("refuses health windows that overlap", () => {
    assert.equal(configProblems(filledIn({ health: { activeThroughDays: 10, quietThroughDays: 5 } })).length, 1);
  });

  it("ships with the Stripe webhook off, so Stripe deploys without a webhook secret", () => {
    assert.equal(config.stripe.webhook, false);
    assert.deepEqual(configProblems(filledIn({ stripe: { ...filledIn().stripe, webhook: false } })), []);
    assert.deepEqual(configProblems(filledIn({ stripe: { ...filledIn().stripe, webhook: true } })), []);
    assert.equal(
      configProblems(filledIn({ stripe: { ...filledIn().stripe, enabled: false, webhook: true } })).length,
      1,
    );
  });

  it("refuses a region that is not a Cloud Functions region id", () => {
    for (const region of ["", "us", "US-CENTRAL1", "us-central1 ", "europe/west1"]) {
      assert.equal(configProblems(filledIn({ region })).length, 1, JSON.stringify(region));
    }
    for (const region of ["us-central1", "europe-west2", "northamerica-northeast1", "asia-southeast1"]) {
      assert.deepEqual(configProblems(filledIn({ region })), [], region);
    }
  });

  it("accepts an https or app-scheme redirect address and refuses an unsafe one", () => {
    const withUris = (extraRedirectUris: string[]) => filledIn({ mcp: { ...filledIn().mcp, extraRedirectUris } });
    assert.deepEqual(
      configProblems(withUris(["https://agent.example.net/oauth/callback", "cursor://anysphere.cursor-mcp/oauth/callback"])),
      [],
    );
    for (const uri of [
      "javascript:alert(1)",
      "data:text/html,x",
      "http://agent.example.net/callback",
      "https://agent.example.net/callback#x",
      "https://user@agent.example.net/callback",
      "HTTPS://agent.example.net/callback",
      "not a url",
    ]) {
      assert.equal(configProblems(withUris([uri])).length, 1, uri);
    }
  });

  it("wants a bare https origin", () => {
    for (const origin of ["http://crm.example.org", "https://crm.example.org/", "https://crm.example.org/app"]) {
      assert.equal(configProblems(filledIn({ mcp: { ...config.mcp, origin } })).length, 1, origin);
    }
  });

  it("refuses a plain-http loopback origin unless the emulator check allows it", () => {
    for (const origin of ["http://127.0.0.1:5055", "http://localhost:5055"]) {
      const candidate = filledIn({ mcp: { ...config.mcp, origin } });
      assert.equal(configProblems(candidate).length, 1, origin);
      assert.deepEqual(configProblems(candidate, { allowLoopbackOrigin: true }), [], origin);
    }
    // The allowance covers loopback hosts over http, bare, and nothing else.
    for (const origin of ["http://crm.example.org", "http://127.0.0.1:5055/", "http://10.0.0.1:5055", "ftp://127.0.0.1"]) {
      const candidate = filledIn({ mcp: { ...config.mcp, origin } });
      assert.equal(configProblems(candidate, { allowLoopbackOrigin: true }).length, 1, origin);
    }
  });
});

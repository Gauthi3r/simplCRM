/**
 * The morning wake-up: what the body carries (ids and reasons only), once a
 * day, https only, the optional bearer key, and a retry only for a call that
 * provably never left the server.
 *
 *   cd functions && npm run build && node --test lib/crm/wake-up.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CrmAttentionItem, CrmTodayView } from "./api-types";
import {
  buildWakeUpPayload,
  classifyWakeUpFailure,
  mayClaimWakeUpDay,
  runCrmWakeUp,
  WAKE_UP_ITEM_LIMIT,
  WAKE_UP_STALE_CLAIM_MS,
  type CrmWakeUpDependencies,
  type CrmWakeUpRecord,
} from "./wake-up";

const NOW = new Date("2026-06-15T09:00:00.000Z");
const DATE = "2026-06-15";

function item(accountId: string, kind: CrmAttentionItem["kind"]): CrmAttentionItem {
  return {
    itemId: `${kind}:${accountId}`,
    accountId,
    accountLabel: "Ada Example",
    accountEmail: "ada@example.com",
    kind,
    priority: "urgent",
    reason: "Private reason text",
    occurredAt: null,
    dueAt: null,
    commercialState: "paying",
    productHealth: "dormant",
    canComplete: kind === "follow_up",
    followUpId: kind === "follow_up" ? "fu-1" : null,
  };
}

function view(overrides: Partial<CrmTodayView> = {}): CrmTodayView {
  return {
    asOf: NOW.toISOString(),
    needsYou: [item("acct-a", "grace_period"), item("acct-b", "follow_up")],
    today: [item("acct-c", "trial_ending")],
    recent: [item("acct-d", "new_signup")],
    ...overrides,
  };
}

type Harness = CrmWakeUpDependencies & {
  posts: Array<{ url: string; headers: Record<string, string>; body: string }>;
  records: CrmWakeUpRecord[];
  sleeps: number[];
  logs: Array<Record<string, unknown>>;
};

function harness(
  outcomes: Array<{ status: number } | Error>,
  overrides: Partial<CrmWakeUpDependencies> = {},
): Harness {
  const posts: Harness["posts"] = [];
  const records: CrmWakeUpRecord[] = [];
  const sleeps: number[] = [];
  const logs: Array<Record<string, unknown>> = [];
  return {
    posts,
    records,
    sleeps,
    logs,
    webhookUrl: "https://agent.example.com/hooks/wake",
    webhookKey: "secret-key",
    today: async () => view(),
    claimDay: async () => true,
    recordOutcome: async (_date, record) => {
      records.push(record);
    },
    post: async (request) => {
      posts.push(request);
      const next = outcomes.shift();
      if (next === undefined) {
        throw new Error("no more outcomes");
      }
      if (next instanceof Error) {
        throw next;
      }
      return next;
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    log: (_level, _event, fields) => {
      logs.push(fields);
    },
    ...overrides,
  };
}

function networkError(code: string): Error {
  return Object.assign(new TypeError("fetch failed"), { cause: { code } });
}

describe("buildWakeUpPayload", () => {
  it("carries ids and reasons for needsYou and today only, never names, addresses or text", () => {
    const payload = buildWakeUpPayload(view(), DATE);
    assert.deepEqual(payload, {
      event: "crm_today",
      date: DATE,
      counts: { needsYou: 2, today: 1, byReason: { grace_period: 1, follow_up: 1, trial_ending: 1 } },
      items: [
        { accountId: "acct-a", reason: "grace_period" },
        { accountId: "acct-b", reason: "follow_up" },
        { accountId: "acct-c", reason: "trial_ending" },
      ],
    });
    const body = JSON.stringify(payload);
    assert.ok(!body.includes("Ada") && !body.includes("example.com") && !body.includes("Private"));
  });

  it("caps the items but counts the whole list", () => {
    const many = Array.from({ length: WAKE_UP_ITEM_LIMIT + 5 }, (_, index) => item(`acct-${index}`, "grace_period"));
    const payload = buildWakeUpPayload(view({ needsYou: many, today: [] }), DATE);
    assert.equal(payload.items.length, WAKE_UP_ITEM_LIMIT);
    assert.equal(payload.counts.byReason.grace_period, WAKE_UP_ITEM_LIMIT + 5);
  });
});

describe("mayClaimWakeUpDay", () => {
  it("allows a first run and a retry after failure, never a second send", () => {
    assert.equal(mayClaimWakeUpDay(null, NOW), true);
    assert.equal(mayClaimWakeUpDay({ outcome: "failed", at: NOW }, NOW), true);
    assert.equal(mayClaimWakeUpDay({ outcome: "sent", at: NOW }, NOW), false);
  });

  it("takes over a claim only once it is stale", () => {
    const live = { outcome: "sending", at: new Date(NOW.getTime() - WAKE_UP_STALE_CLAIM_MS) };
    const dead = { outcome: "sending", at: new Date(NOW.getTime() - WAKE_UP_STALE_CLAIM_MS - 1) };
    assert.equal(mayClaimWakeUpDay(live, NOW), false);
    assert.equal(mayClaimWakeUpDay(dead, NOW), true);
    assert.equal(mayClaimWakeUpDay({ outcome: "sending", at: null }, NOW), false);
  });
});

describe("classifyWakeUpFailure", () => {
  it("retries only a call that never left the server", () => {
    assert.deepEqual(classifyWakeUpFailure(networkError("ENOTFOUND")), { code: "ENOTFOUND", retry: true });
    assert.deepEqual(classifyWakeUpFailure(networkError("ECONNREFUSED")), { code: "ECONNREFUSED", retry: true });
    assert.deepEqual(classifyWakeUpFailure(networkError("ECONNRESET")), { code: "ECONNRESET", retry: false });
    assert.deepEqual(classifyWakeUpFailure(Object.assign(new Error("t"), { name: "TimeoutError" })), {
      code: "TimeoutError",
      retry: false,
    });
    assert.deepEqual(classifyWakeUpFailure(networkError("not a code: https://x")), {
      code: "unknown_error",
      retry: false,
    });
  });
});

describe("runCrmWakeUp", () => {
  it("posts once with the bearer key, and records sent", async () => {
    const deps = harness([{ status: 202 }]);
    const record = await runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps });
    assert.equal(record?.outcome, "sent");
    assert.equal(record?.items, 3);
    assert.equal(deps.posts.length, 1);
    assert.equal(deps.posts[0].headers.authorization, "Bearer secret-key");
    assert.equal(deps.records.length, 1);
  });

  it("sends no Authorization header when no key is set", async () => {
    const deps = harness([{ status: 200 }], { webhookKey: "  " });
    await runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps });
    assert.equal("authorization" in deps.posts[0].headers, false);
  });

  it("does nothing but record not_configured for a missing or http address", async () => {
    for (const webhookUrl of ["", "http://agent.example.com/hook"]) {
      let claimed = false;
      const deps = harness([], {
        webhookUrl,
        claimDay: async () => {
          claimed = true;
          return true;
        },
      });
      const record = await runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps });
      assert.equal(record?.outcome, "not_configured");
      assert.equal(claimed, false);
      assert.equal(deps.posts.length, 0);
    }
  });

  it("sends nothing when the day is already claimed", async () => {
    const deps = harness([], { claimDay: async () => false });
    assert.equal(await runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps }), null);
    assert.equal(deps.posts.length, 0);
    assert.equal(deps.records.length, 0);
  });

  it("records empty when only recent news is on the list", async () => {
    const deps = harness([], { today: async () => view({ needsYou: [], today: [] }) });
    assert.equal((await runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps }))?.outcome, "empty");
    assert.equal(deps.posts.length, 0);
  });

  it("records list_failed and rethrows when the list cannot be built", async () => {
    const deps = harness([], {
      today: async () => {
        throw new Error("firestore down");
      },
    });
    await assert.rejects(runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps }), /firestore down/);
    assert.equal(deps.records[0].outcome, "list_failed");
  });

  it("retries once after a refused connection, then gives up as failed", async () => {
    const deps = harness([networkError("ECONNREFUSED"), networkError("ECONNREFUSED")]);
    const record = await runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps });
    assert.equal(record?.outcome, "failed");
    assert.equal(record?.attempts, 2);
    assert.equal(deps.sleeps.length, 1);
  });

  it("succeeds on the retry after a name that did not resolve", async () => {
    const deps = harness([networkError("ENOTFOUND"), { status: 200 }]);
    assert.equal((await runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps }))?.outcome, "sent");
  });

  it("never repeats a call that may have arrived", async () => {
    const timedOut = harness([Object.assign(new Error("t"), { name: "TimeoutError" })]);
    assert.equal((await runCrmWakeUp({ now: NOW, date: DATE, dependencies: timedOut }))?.outcome, "unknown");
    assert.equal(timedOut.posts.length, 1);

    const serverError = harness([{ status: 503 }]);
    const record = await runCrmWakeUp({ now: NOW, date: DATE, dependencies: serverError });
    assert.equal(record?.outcome, "failed");
    assert.equal(record?.status, 503);
    assert.equal(serverError.posts.length, 1);
  });

  it("logs counts and codes, never the address, the key or an account", async () => {
    const deps = harness([{ status: 200 }]);
    await runCrmWakeUp({ now: NOW, date: DATE, dependencies: deps });
    const logged = JSON.stringify(deps.logs);
    assert.ok(!logged.includes("agent.example.com") && !logged.includes("secret-key") && !logged.includes("acct-"));
  });
});

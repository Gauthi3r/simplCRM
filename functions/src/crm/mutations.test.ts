/**
 * Notes, follow-ups and erasure: input validation before any write, the
 * per-account limits, idempotent completion, and an erasure that reaches
 * every CRM collection holding the user.
 *
 *   cd functions && npm run build && node --test lib/crm/mutations.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpsError } from "firebase-functions/v2/https";

import {
  CRM_FOLLOW_UP_LIMIT,
  CRM_NOTE_LIMIT,
  createCrmMutationStore,
  eraseCrmAccountWithDependencies,
  parseDueAt,
  parseText,
  type CrmFollowUpDocument,
  type CrmMutationDependencies,
  type CrmNoteDocument,
} from "./mutations";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const DAY_MS = 86_400_000;

type Recorder = CrmMutationDependencies & {
  notes: CrmNoteDocument[];
  followUps: Map<string, CrmFollowUpDocument>;
  deleted: string[];
};

function recorder(overrides: Partial<CrmMutationDependencies> = {}): Recorder {
  const notes: CrmNoteDocument[] = [];
  const followUps = new Map<string, CrmFollowUpDocument>();
  const deleted: string[] = [];
  return {
    notes,
    followUps,
    deleted,
    accountExists: async (accountId) => accountId === "acct-a",
    countNotes: async () => notes.length,
    createNote: async (data) => {
      notes.push(data);
    },
    countFollowUps: async () => followUps.size,
    createFollowUp: async (data) => {
      const id = `fu-${followUps.size + 1}`;
      followUps.set(id, data);
      return id;
    },
    getFollowUp: async (id) => (followUps.has(id) ? { id, data: followUps.get(id) } : null),
    deleteFollowUp: async (id) => {
      deleted.push(id);
      followUps.delete(id);
    },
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

describe("parseText", () => {
  it("trims, and counts characters rather than UTF-16 units", () => {
    assert.equal(parseText("  hello ", "body", 5), "hello");
    assert.equal(parseText("😀😀", "body", 2), "😀😀");
    assert.throws(() => parseText("   ", "body", 5), /blank/);
    assert.throws(() => parseText("abcdef", "body", 5), /5 characters/);
    assert.throws(() => parseText(4, "body", 5), /string/);
  });
});

describe("parseDueAt", () => {
  it("accepts a canonical instant between now and a year ahead", () => {
    assert.equal(parseDueAt(NOW.toISOString(), NOW).getTime(), NOW.getTime());
    const limit = new Date(NOW.getTime() + 365 * DAY_MS).toISOString();
    assert.equal(parseDueAt(limit, NOW).toISOString(), limit);
  });

  it("refuses a non-canonical, past or too distant date", () => {
    for (const value of ["2026-06-20", "2026-06-20T09:00:00Z", "2026-02-30T00:00:00.000Z", 1_800_000_000_000]) {
      assert.throws(() => parseDueAt(value, NOW), /canonical/);
    }
    assert.throws(() => parseDueAt(new Date(NOW.getTime() - 1).toISOString(), NOW), /between now/);
    assert.throws(() => parseDueAt(new Date(NOW.getTime() + 365 * DAY_MS + 1).toISOString(), NOW), /between now/);
  });
});

describe("createCrmMutationStore", () => {
  it("writes a trimmed note stamped with the operator and the server's time", async () => {
    const deps = recorder();
    const result = await createCrmMutationStore(deps).createNote({
      accountId: "acct-a",
      body: " Renewing in March ",
      createdByUid: "op-1",
      now: NOW,
    });
    assert.deepEqual(result, { accountId: "acct-a", changedAt: NOW.toISOString(), changed: true });
    assert.equal(deps.notes[0].body, "Renewing in March");
    assert.equal(deps.notes[0].createdByUid, "op-1");
    assert.equal(deps.notes[0].createdAt.toMillis(), NOW.getTime());
  });

  it("validates before looking the account up, and refuses an unknown account", async () => {
    let lookups = 0;
    const deps = recorder({
      accountExists: async () => {
        lookups += 1;
        return false;
      },
    });
    const store = createCrmMutationStore(deps);
    await rejectsWith(store.createNote({ accountId: "acct-a", body: "", createdByUid: "op", now: NOW }), "invalid-argument");
    assert.equal(lookups, 0);
    await rejectsWith(store.createNote({ accountId: "nobody", body: "x", createdByUid: "op", now: NOW }), "not-found");
  });

  it("stops at the note and follow-up limits", async () => {
    const store = createCrmMutationStore(
      recorder({ countNotes: async () => CRM_NOTE_LIMIT, countFollowUps: async () => CRM_FOLLOW_UP_LIMIT }),
    );
    await rejectsWith(store.createNote({ accountId: "acct-a", body: "x", createdByUid: "op", now: NOW }), "failed-precondition");
    await rejectsWith(
      store.addFollowUp({
        accountId: "acct-a",
        title: "t",
        reason: "r",
        dueAt: NOW.toISOString(),
        createdByUid: "op",
        createdVia: "portal",
        now: NOW,
      }),
      "failed-precondition",
    );
  });

  it("adds a follow-up recording who wrote it, and returns its id", async () => {
    const deps = recorder();
    const dueAt = new Date(NOW.getTime() + DAY_MS).toISOString();
    const result = await createCrmMutationStore(deps).addFollowUp({
      accountId: "acct-a",
      title: " Call ",
      reason: "Asked for a call",
      dueAt,
      createdByUid: "op",
      createdVia: "agent",
      now: NOW,
    });
    assert.equal(result.followUpId, "fu-1");
    const stored = deps.followUps.get("fu-1");
    assert.equal(stored?.title, "Call");
    assert.equal(stored?.createdVia, "agent");
    assert.equal(stored?.dueAt.toDate().toISOString(), dueAt);
  });

  it("completes a follow-up once, and treats a second press or another account's id as already done", async () => {
    const deps = recorder();
    const store = createCrmMutationStore(deps);
    await store.addFollowUp({
      accountId: "acct-a",
      title: "t",
      reason: "r",
      dueAt: NOW.toISOString(),
      createdByUid: "op",
      createdVia: "portal",
      now: NOW,
    });
    deps.followUps.set("fu-other", { ...deps.followUps.get("fu-1")!, accountId: "acct-b" });

    assert.equal((await store.completeFollowUp({ accountId: "acct-a", followUpId: "fu-1", now: NOW })).changed, true);
    assert.equal((await store.completeFollowUp({ accountId: "acct-a", followUpId: "fu-1", now: NOW })).changed, false);
    assert.equal((await store.completeFollowUp({ accountId: "acct-a", followUpId: "fu-other", now: NOW })).changed, false);
    assert.deepEqual(deps.deleted, ["fu-1"]);
  });
});

describe("eraseCrmAccountWithDependencies", () => {
  it("deletes the record, the Stripe copy, every note and every follow-up", async () => {
    const batches: string[][] = [];
    await eraseCrmAccountWithDependencies("acct-a", {
      listNoteDocumentPaths: async () => ["crmNotes/n2", "crmNotes/n1"],
      listFollowUpDocumentPaths: async () => ["crmFollowUps/f1"],
      commitDeleteBatch: async (paths) => {
        batches.push([...paths]);
      },
    });
    assert.deepEqual(batches, [
      ["crmAccounts/acct-a", "crmBilling/acct-a", "crmNotes/n1", "crmNotes/n2", "crmFollowUps/f1"],
    ]);
  });

  it("splits a large erasure into batches of 400", async () => {
    const sizes: number[] = [];
    await eraseCrmAccountWithDependencies("acct-a", {
      listNoteDocumentPaths: async () => Array.from({ length: 500 }, (_, index) => `crmNotes/n${index}`),
      listFollowUpDocumentPaths: async () => [],
      commitDeleteBatch: async (paths) => {
        sizes.push(paths.length);
      },
    });
    assert.deepEqual(sizes, [400, 102]);
  });
});

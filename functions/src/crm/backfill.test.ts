/**
 * The projection rebuild: the repair tool, and what the daily refresh runs.
 *
 * Four properties: discovery unions Auth with the stored records (so a
 * record whose user has gone is found and deleted), each id is refreshed
 * once, batches never overlap, and a failure stops the run instead of
 * reporting a partial repair as complete.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CrmAccount } from "./types";
import { CRM_BACKFILL_BATCH_SIZE, runCrmBackfill, type CrmBackfillDependencies } from "./backfill";

/** A refreshed record. Only its non-nullness is ever read. */
const REFRESHED = {} as CrmAccount;

function ids(count: number, prefix = "uid"): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
}

async function settle(): Promise<void> {
  for (let tick = 0; tick < 50; tick += 1) {
    await Promise.resolve();
  }
}

function fake(seed: {
  authPages?: Array<{ uids: string[]; nextPageToken: string | undefined }>;
  storedIds?: string[];
  refresh?: (accountId: string) => Promise<CrmAccount | null>;
}) {
  const calls = { pageTokens: [] as Array<string | undefined>, refreshed: [] as string[] };
  const pages = seed.authPages ?? [{ uids: [], nextPageToken: undefined }];
  let page = 0;
  const dependencies: CrmBackfillDependencies = {
    async listAuthUids(pageToken) {
      calls.pageTokens.push(pageToken);
      return pages[page++] ?? { uids: [], nextPageToken: undefined };
    },
    async listStoredIds() {
      return seed.storedIds ?? [];
    },
    async refreshAccount(accountId) {
      calls.refreshed.push(accountId);
      return seed.refresh === undefined ? REFRESHED : seed.refresh(accountId);
    },
  };
  return { calls, dependencies };
}

describe("runCrmBackfill", () => {
  it("follows every Auth page", async () => {
    const { calls, dependencies } = fake({
      authPages: [
        { uids: ["a", "b"], nextPageToken: "p2" },
        { uids: ["c"], nextPageToken: undefined },
      ],
    });
    const result = await runCrmBackfill(dependencies);
    assert.deepEqual(calls.pageTokens, [undefined, "p2"]);
    assert.deepEqual(result, { discovered: 3, refreshed: 3, deletedStale: 0 });
  });

  it("refreshes a stored record or Stripe copy whose user is gone, which deletes it, and counts it", async () => {
    const { calls, dependencies } = fake({
      authPages: [{ uids: ["live"], nextPageToken: undefined }],
      storedIds: ["live", "gone"],
      refresh: async (accountId) => (accountId === "gone" ? null : REFRESHED),
    });
    const result = await runCrmBackfill(dependencies);
    assert.deepEqual(calls.refreshed, ["live", "gone"]);
    assert.deepEqual(result, { discovered: 2, refreshed: 1, deletedStale: 1 });
  });

  it("refreshes each id once and skips blanks", async () => {
    const { calls, dependencies } = fake({
      authPages: [{ uids: ["a", "b", " ", "a"], nextPageToken: undefined }],
      storedIds: ["b", "c"],
    });
    await runCrmBackfill(dependencies);
    assert.deepEqual(calls.refreshed, ["a", "b", "c"]);
  });

  it("never starts a batch before the previous one has finished", async () => {
    const releases: Array<() => void> = [];
    let running = 0;
    let peak = 0;
    const { calls, dependencies } = fake({
      authPages: [{ uids: ids(CRM_BACKFILL_BATCH_SIZE + 3), nextPageToken: undefined }],
      refresh: () =>
        new Promise((resolve) => {
          running += 1;
          peak = Math.max(peak, running);
          releases.push(() => {
            running -= 1;
            resolve(REFRESHED);
          });
        }),
    });
    const run = runCrmBackfill(dependencies);
    await settle();
    assert.equal(calls.refreshed.length, CRM_BACKFILL_BATCH_SIZE);
    releases.splice(0).forEach((release) => release());
    await settle();
    assert.equal(calls.refreshed.length, CRM_BACKFILL_BATCH_SIZE + 3);
    releases.splice(0).forEach((release) => release());
    await run;
    assert.equal(peak, CRM_BACKFILL_BATCH_SIZE);
  });

  it("stops at the first failure without starting the next batch", async () => {
    const { calls, dependencies } = fake({
      authPages: [{ uids: ids(CRM_BACKFILL_BATCH_SIZE * 2), nextPageToken: undefined }],
      refresh: async (accountId) => {
        if (accountId === "uid-3") {
          throw new Error("refresh failed");
        }
        return REFRESHED;
      },
    });
    await assert.rejects(runCrmBackfill(dependencies), /refresh failed/);
    assert.equal(calls.refreshed.length, CRM_BACKFILL_BATCH_SIZE);
  });
});

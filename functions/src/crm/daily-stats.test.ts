/**
 * The daily totals behind Growth: counting a projection, reading stored days
 * leniently, and keeping only the newest days.
 *
 *   cd functions && npm run build && node --test lib/crm/daily-stats.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Timestamp } from "firebase-admin/firestore";

import {
  buildCrmDailyStats,
  createDailyStatsStore,
  GROWTH_HISTORY_LIMIT,
  newestFirst,
  readDailyStatsDay,
} from "./daily-stats";

const NOW = new Date("2026-06-15T05:00:00.000Z");

describe("buildCrmDailyStats", () => {
  it("counts accounts by commercial state and health", () => {
    const counts = buildCrmDailyStats([
      { commercialState: "paying", productHealth: "active" },
      { commercialState: "paying", productHealth: "dormant" },
      { commercialState: "trial", productHealth: "active" },
      { commercialState: "grace_period", productHealth: null },
      { commercialState: "mystery" },
    ], true);
    assert.deepEqual(counts, {
      accounts: 5,
      byCommercialState: { signup: 0, trial: 1, paying: 2, grace_period: 1, lapsed: 0 },
      payingAccounts: 2,
      trialAccounts: 1,
      activeAccounts: 2,
    });
  });

  it("counts an empty projection as zeros", () => {
    assert.equal(buildCrmDailyStats([], true).accounts, 0);
    assert.equal(buildCrmDailyStats([], true).activeAccounts, 0);
  });

  it("records active accounts as null, not zero, when no activity source is configured", () => {
    const counts = buildCrmDailyStats([{ commercialState: "paying", productHealth: null }], false);
    assert.equal(counts.activeAccounts, null);
    assert.equal(counts.payingAccounts, 1);
  });
});

describe("readDailyStatsDay", () => {
  const stored = {
    accounts: 3,
    byCommercialState: { signup: 1, trial: 1, paying: 1 },
    payingAccounts: 1,
    trialAccounts: 1,
    activeAccounts: 2,
    recordedAt: Timestamp.fromDate(NOW),
    mrrAmount: 1900.4,
    currency: "eur",
  };

  it("reads a stored day, filling missing states with zero", () => {
    const day = readDailyStatsDay("2026-06-15", stored);
    assert.equal(day?.recordedAt, NOW.toISOString());
    assert.deepEqual(day?.byCommercialState, { signup: 1, trial: 1, paying: 1, grace_period: 0, lapsed: 0 });
    assert.equal(day?.mrrAmount, 1900);
    assert.equal(day?.currency, "eur");
  });

  it("reads a stored null active count as not tracked, never as zero", () => {
    assert.equal(readDailyStatsDay("2026-06-15", { ...stored, activeAccounts: null })?.activeAccounts, null);
    assert.equal(readDailyStatsDay("2026-06-15", stored)?.activeAccounts, 2);
  });

  it("reads a day without revenue as null revenue and null currency", () => {
    const day = readDailyStatsDay("2026-06-15", { ...stored, mrrAmount: null, currency: "eur" });
    assert.equal(day?.mrrAmount, null);
    assert.equal(day?.currency, null);
  });

  it("skips a document this code did not write", () => {
    assert.equal(readDailyStatsDay("latest", stored), null);
    assert.equal(readDailyStatsDay("2026-06-15", { ...stored, recordedAt: "today" }), null);
  });
});

describe("growthHistory", () => {
  it("returns the newest days oldest first and says when it left some out", async () => {
    const day = (id: string) => ({ id, data: { byCommercialState: {}, recordedAt: Timestamp.fromDate(NOW) } });
    let asked = 0;
    const store = createDailyStatsStore({
      listNewestDays: async (limit) => {
        asked = limit;
        return [day("2026-06-15"), day("2026-06-14"), day("not-a-date")];
      },
    });
    const view = await store.growthHistory(NOW);
    assert.equal(asked, GROWTH_HISTORY_LIMIT + 1);
    assert.deepEqual(view.days.map((entry) => entry.date), ["2026-06-14", "2026-06-15"]);
    assert.equal(view.truncated, false);
  });

  it("keeps the tail of an oldest-first list, newest first", () => {
    assert.deepEqual(newestFirst([1, 2, 3, 4], 2), [4, 3]);
    assert.deepEqual(newestFirst([1], 5), [1]);
  });
});

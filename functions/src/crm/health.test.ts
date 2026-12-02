/**
 * Product health boundaries. An off-by-one day moves a customer on or off the
 * attention list, so each edge is pinned to the millisecond.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { deriveProductHealth } from "./health";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const DAY_MS = 86_400_000;
const CONFIG = { activeThroughDays: 7, quietThroughDays: 13 };

function healthAt(elapsedMs: number | null, config = CONFIG) {
  return deriveProductHealth({
    lastActivityAt: elapsedMs === null ? null : new Date(NOW.getTime() - elapsedMs),
    now: NOW,
    config,
  });
}

describe("deriveProductHealth", () => {
  it("returns never_active without activity", () => {
    assert.equal(healthAt(null), "never_active");
  });

  it("keeps the whole of day 7 active and becomes quiet a millisecond later", () => {
    assert.equal(healthAt(7 * DAY_MS), "active");
    assert.equal(healthAt(7 * DAY_MS + 1), "quiet");
  });

  it("stays quiet until the start of day 14, then turns dormant", () => {
    assert.equal(healthAt(13 * DAY_MS), "quiet");
    assert.equal(healthAt(14 * DAY_MS - 1), "quiet");
    assert.equal(healthAt(14 * DAY_MS), "dormant");
  });

  it("treats activity stamped ahead of the clock as happening now", () => {
    assert.equal(healthAt(-DAY_MS), "active");
  });

  it("follows the configured windows", () => {
    const config = { activeThroughDays: 1, quietThroughDays: 2 };
    assert.equal(healthAt(DAY_MS, config), "active");
    assert.equal(healthAt(2 * DAY_MS, config), "quiet");
    assert.equal(healthAt(3 * DAY_MS, config), "dormant");
  });

  it("refuses a malformed configuration even without activity", () => {
    assert.throws(() => healthAt(null, { activeThroughDays: -1, quietThroughDays: 3 }), /activeThroughDays/);
    assert.throws(() => healthAt(null, { activeThroughDays: 5, quietThroughDays: 3 }), /quietThroughDays/);
  });
});

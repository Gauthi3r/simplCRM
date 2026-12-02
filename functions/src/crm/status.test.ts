/**
 * The CRM's own status: the local day, projection freshness, today's
 * wake-up record, and an honest list of which sources are read.
 *
 *   cd functions && npm run build && node --test lib/crm/status.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Timestamp } from "firebase-admin/firestore";

import { createStatusStore, describeSources, readWakeUpStatus, type CrmStatusConfig } from "./status";

const NOW = new Date("2026-06-15T02:00:00.000Z");

const BASE_CONFIG: CrmStatusConfig = {
  timeZone: "UTC",
  usersCollection: "users",
  profileFields: { email: "email", displayName: "displayName", createdAt: "createdAt", source: "source" },
  activityCollections: ["orders"],
  stripeEnabled: true,
  stripeWebhook: false,
  wakeUp: { enabled: true, schedule: "0 9 * * *" },
};

describe("readWakeUpStatus", () => {
  it("returns null when the wake-up has not run today", () => {
    assert.equal(readWakeUpStatus("2026-06-15", null), null);
  });

  it("reads a stored record, and an unknown outcome as other", () => {
    const at = Timestamp.fromDate(NOW);
    assert.deepEqual(readWakeUpStatus("2026-06-15", { outcome: "sent", items: 3, total: 3, at }), {
      date: "2026-06-15",
      outcome: "sent",
      items: 3,
      total: 3,
      at: NOW.toISOString(),
    });
    const odd = readWakeUpStatus("2026-06-15", { outcome: "exploded", items: -1, total: "many" });
    assert.deepEqual(odd, { date: "2026-06-15", outcome: "other", items: 0, total: 0, at: null });
  });
});

describe("describeSources", () => {
  it("says every configured source is connected", () => {
    const sources = describeSources(BASE_CONFIG);
    assert.deepEqual(
      sources.map((source) => [source.source, source.status]),
      [
        ["firebase_auth", "connected"],
        ["user_profiles", "connected"],
        ["activity", "connected"],
        ["stripe", "connected"],
      ],
    );
    assert.match(sources[2].covers, /"orders"/);
    assert.match(sources[3].covers, /abandoned checkouts are not tracked/);
    assert.match(sources[3].covers, /once a day/);
    assert.match(describeSources({ ...BASE_CONFIG, stripeWebhook: true })[3].covers, /within seconds/);
  });

  it("lists every profile field the projection reads, and only those", () => {
    const covers = describeSources(BASE_CONFIG)[1].covers;
    for (const field of ['"displayName"', '"source"', '"email"', '"createdAt"']) {
      assert.ok(covers.includes(field), field);
    }
    const nameOnly = describeSources({ ...BASE_CONFIG, profileFields: { displayName: "name" } })[1].covers;
    assert.match(nameOnly, /display name \("name"/);
    assert.doesNotMatch(nameOnly, /source|email|sign-up/);
    assert.match(describeSources({ ...BASE_CONFIG, profileFields: {} })[1].covers, /nothing is read/);
  });

  it("says the operators are left out of the customers", () => {
    assert.match(describeSources(BASE_CONFIG)[0].covers, /operators/);
  });

  it("says plainly what is not tracked, so nobody reports it as zero", () => {
    const sources = describeSources({ ...BASE_CONFIG, usersCollection: null, activityCollections: [], stripeEnabled: false });
    const byName = Object.fromEntries(sources.map((source) => [source.source, source]));
    assert.equal(byName.user_profiles.status, "not_connected");
    assert.equal(byName.activity.status, "not_connected");
    assert.match(byName.activity.covers, /not tracked/);
    assert.match(byName.activity.covers, /never as zero/);
    assert.equal(byName.stripe.status, "not_connected");
    assert.match(byName.stripe.covers, /every account reads as signup/);
  });
});

describe("createStatusStore", () => {
  it("reads today's wake-up by the local date in the configured timezone", async () => {
    let asked: string | null = null;
    const store = createStatusStore(
      {
        projectionStatus: async (now) => ({
          asOf: now.toISOString(),
          projectionCount: 5,
          staleProjectionCount: 1,
          latestProjectionAt: null,
        }),
        readWakeUp: async (date) => {
          asked = date;
          return null;
        },
      },
      // 02:00 UTC is still the previous evening in Los Angeles.
      { ...BASE_CONFIG, timeZone: "America/Los_Angeles" },
    );
    const view = await store.status(NOW);
    assert.equal(asked, "2026-06-14");
    assert.equal(view.dayKey, "2026-06-14");
    assert.equal(view.timeZone, "America/Los_Angeles");
    assert.deepEqual(view.projection, { projectionCount: 5, staleProjectionCount: 1, latestProjectionAt: null });
    assert.deepEqual(view.wakeUp, { enabled: true, schedule: "0 9 * * *", today: null });
    assert.equal(view.sources.length, 4);
  });
});

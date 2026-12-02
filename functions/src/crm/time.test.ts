/**
 * Calendar days in a configured timezone, including the two days a year when
 * a zone changes its clocks and a day is 23 or 25 hours long.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { calendarDay, dateKey, dayBounds, zoneOffsetMsAt } from "./time";

const HOUR_MS = 3_600_000;

describe("zoneOffsetMsAt", () => {
  it("reads standard and summer offsets", () => {
    assert.equal(zoneOffsetMsAt(Date.parse("2026-01-15T12:00:00.000Z"), "UTC"), 0);
    assert.equal(zoneOffsetMsAt(Date.parse("2026-01-15T12:00:00.000Z"), "America/New_York"), -5 * HOUR_MS);
    assert.equal(zoneOffsetMsAt(Date.parse("2026-07-15T12:00:00.000Z"), "America/New_York"), -4 * HOUR_MS);
    assert.equal(zoneOffsetMsAt(Date.parse("2026-07-15T12:00:00.000Z"), "Asia/Kolkata"), 5.5 * HOUR_MS);
  });
});

describe("dateKey", () => {
  it("names the local date, which can differ from the UTC one", () => {
    const instant = new Date("2026-03-10T03:00:00.000Z");
    assert.equal(dateKey(instant, "UTC"), "2026-03-10");
    assert.equal(dateKey(instant, "America/Los_Angeles"), "2026-03-09");
    assert.equal(dateKey(instant, "Pacific/Auckland"), "2026-03-10");
  });

  it("refuses an invalid instant", () => {
    assert.throws(() => dateKey(new Date(Number.NaN), "UTC"), /valid date/);
  });
});

describe("calendarDay", () => {
  it("bounds a day in UTC", () => {
    const day = calendarDay(new Date("2026-05-05T10:00:00.000Z"), 0, "UTC");
    assert.equal(day.start.toISOString(), "2026-05-05T00:00:00.000Z");
    assert.equal(day.end.toISOString(), "2026-05-05T23:59:59.999Z");
  });

  it("bounds a local day by its own midnight", () => {
    const { todayStart, todayEnd } = dayBounds(new Date("2026-05-05T02:00:00.000Z"), "America/New_York");
    assert.equal(todayStart.toISOString(), "2026-05-04T04:00:00.000Z");
    assert.equal(todayEnd.toISOString(), "2026-05-05T03:59:59.999Z");
  });

  it("makes the spring-forward day 23 hours long and the fall-back day 25", () => {
    const spring = calendarDay(new Date("2026-03-08T15:00:00.000Z"), 0, "America/New_York");
    assert.equal(spring.end.getTime() + 1 - spring.start.getTime(), 23 * HOUR_MS);
    const autumn = calendarDay(new Date("2026-11-01T15:00:00.000Z"), 0, "America/New_York");
    assert.equal(autumn.end.getTime() + 1 - autumn.start.getTime(), 25 * HOUR_MS);
  });

  it("counts days from today across a month end", () => {
    const tomorrow = calendarDay(new Date("2026-01-31T12:00:00.000Z"), 1, "Europe/Berlin");
    assert.equal(tomorrow.start.toISOString(), "2026-01-31T23:00:00.000Z");
    const yesterday = calendarDay(new Date("2026-03-01T12:00:00.000Z"), -1, "UTC");
    assert.equal(yesterday.start.toISOString(), "2026-02-28T00:00:00.000Z");
  });

  it("refuses a fractional offset", () => {
    assert.throws(() => calendarDay(new Date(), 0.5, "UTC"), /whole number/);
  });
});

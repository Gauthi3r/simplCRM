import { describe, expect, it } from "vitest";

import {
  dateAfterDaysIn,
  dateKeyIn,
  dayBoundsIn,
  endOfDateIn,
  isValidTimeZone,
  startOfDateIn,
  timeOfDayIn,
} from "./zoned-time";

describe("zoned-time", () => {
  it("places an instant on the zone's calendar date, not UTC's", () => {
    expect(dateKeyIn("2026-07-01T23:30:00.000Z", "UTC")).toBe("2026-07-01");
    expect(dateKeyIn("2026-07-01T23:30:00.000Z", "Europe/Berlin")).toBe("2026-07-02");
    expect(dateKeyIn("2026-07-02T03:30:00.000Z", "America/New_York")).toBe("2026-07-01");
  });

  it("starts and ends a day at local midnight in summer and winter", () => {
    expect(startOfDateIn("2026-07-01", "America/New_York")).toBe("2026-07-01T04:00:00.000Z");
    expect(startOfDateIn("2026-01-15", "America/New_York")).toBe("2026-01-15T05:00:00.000Z");
    expect(endOfDateIn("2026-07-01", "America/New_York")).toBe("2026-07-02T03:59:59.999Z");
  });

  it("gives a day with a clock change its real length", () => {
    // New York springs forward on 8 March 2026: that day is 23 hours long.
    const start = Date.parse(startOfDateIn("2026-03-08", "America/New_York"));
    const end = Date.parse(endOfDateIn("2026-03-08", "America/New_York")) + 1;
    expect((end - start) / 3_600_000).toBe(23);
  });

  it("works across the date line", () => {
    expect(dayBoundsIn("2026-05-10T12:00:00.000Z", "Pacific/Auckland")).toEqual({
      start: "2026-05-10T12:00:00.000Z",
      end: "2026-05-11T11:59:59.999Z",
    });
  });

  it("moves by calendar days, across month ends", () => {
    expect(dateAfterDaysIn("2026-03-31T12:00:00.000Z", 1, "UTC")).toBe("2026-04-01");
    expect(dateAfterDaysIn("2026-03-01T12:00:00.000Z", -1, "UTC")).toBe("2026-02-28");
  });

  it("reads the wall clock", () => {
    expect(timeOfDayIn("2026-07-01T07:05:00.000Z", "Asia/Tokyo")).toBe("16:05");
  });

  it("refuses a date that is not a calendar date", () => {
    expect(() => startOfDateIn("2026-02-30", "UTC")).toThrow();
    expect(() => startOfDateIn("July 1", "UTC")).toThrow();
  });

  it("knows a real zone from a made-up one", () => {
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
  });
});

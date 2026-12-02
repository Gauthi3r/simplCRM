import { describe, expect, it } from "vitest";

import {
  codePointLength,
  displayNameFor,
  dueDateToIso,
  EM_DASH,
  formatAbsolute,
  formatDayAndTime,
  formatDayMonth,
  formatIsoDateInput,
  formatMonthShort,
  formatMonthYear,
  formatRelative,
} from "@/lib/format";

const NOW = "2026-08-23T09:00:00.000Z";

describe("formatRelative", () => {
  it("describes recent past without promising punctuality", () => {
    expect(formatRelative("2026-08-23T06:00:00.000Z", NOW)).toBe("3 hours ago");
    expect(formatRelative("2026-08-23T08:59:10.000Z", NOW)).toBe("just now");
    expect(formatRelative("2026-08-22T09:00:00.000Z", NOW)).toBe("1 day ago");
    expect(formatRelative("2026-08-15T09:00:00.000Z", NOW)).toBe("8 days ago");
  });

  it("describes the future", () => {
    expect(formatRelative("2026-08-24T09:00:00.000Z", NOW)).toBe("in 1 day");
    expect(formatRelative("2026-08-23T12:00:00.000Z", NOW)).toBe("in 3 hours");
  });

  it("returns a dash for a missing instant", () => {
    expect(formatRelative(null, NOW)).toBe("—");
  });
});

describe("codePointLength", () => {
  it("counts surrogate pairs as one character", () => {
    expect(codePointLength("😀".repeat(4_000))).toBe(4_000);
    expect(codePointLength("😀".repeat(4_001))).toBe(4_001);
  });
});

describe("formatAbsolute", () => {
  it("formats a stable UK date", () => {
    expect(formatAbsolute("2026-08-23T09:00:00.000Z")).toBe("23 Aug 2026");
    expect(formatAbsolute(null)).toBe("—");
  });
});

describe("formatDayAndTime", () => {
  it("formats a stable date and time", () => {
    expect(formatDayAndTime("2026-08-23T09:05:00.000Z")).toBe("23 Aug 2026, 09:05");
  });
});

describe("formatIsoDateInput", () => {
  it("round-trips a date input value", () => {
    expect(formatIsoDateInput("2026-08-23T09:00:00.000Z")).toBe("2026-08-23");
  });
});

describe("displayNameFor", () => {
  it("falls back to the current email, then to a neutral label", () => {
    expect(displayNameFor("Anna Wilson", "anna@x.example")).toBe("Anna Wilson");
    expect(displayNameFor(null, "anna@x.example")).toBe("anna@x.example");
    expect(displayNameFor(null, null)).toBe("Unnamed signup");
    expect(displayNameFor("   ", "anna@x.example")).toBe("anna@x.example");
  });
});

describe("dueDateToIso", () => {
  it("encodes a selected date at the end of that day in the CRM's zone", () => {
    expect(dueDateToIso("2026-08-25", "Europe/Berlin")).toBe("2026-08-25T21:59:59.999Z");
    expect(dueDateToIso("2026-08-25", "America/New_York")).toBe("2026-08-26T03:59:59.999Z");
    expect(dueDateToIso("2026-08-25", "UTC")).toBe("2026-08-25T23:59:59.999Z");
  });

  it("leaves a past date alone so it is rejected rather than clamped", () => {
    expect(dueDateToIso("2026-08-20", "UTC")).toBe("2026-08-20T23:59:59.999Z");
  });

  it("always returns canonical ISO, which is the only form the server takes", () => {
    const iso = dueDateToIso("2026-08-25", "Asia/Kolkata");
    expect(new Date(iso).toISOString()).toBe(iso);
  });
});

describe("dates in a time zone", () => {
  it("prints the date and clock where the CRM keeps its days", () => {
    expect(formatAbsolute("2026-08-25T23:30:00.000Z", "Europe/Berlin")).toBe("26 Aug 2026");
    expect(formatDayAndTime("2026-08-25T23:30:00.000Z", "Europe/Berlin")).toBe("26 Aug 2026, 01:30");
    expect(formatDayAndTime("2026-08-25T23:30:00.000Z")).toBe("25 Aug 2026, 23:30");
  });
});

describe("axis and tooltip date labels", () => {
  it("formats a compact day and month with no year", () => {
    expect(formatDayMonth("2026-08-03T09:00:00.000Z")).toBe("3 Aug");
    expect(formatDayMonth("2026-12-28T23:59:59.000Z")).toBe("28 Dec");
  });

  it("formats the month alone and the month spelled out", () => {
    expect(formatMonthShort("2026-08-23T09:00:00.000Z")).toBe("Aug");
    expect(formatMonthYear("2026-08-23T09:00:00.000Z")).toBe("August 2026");
  });

  it("reads the UTC calendar, not the machine's", () => {
    // 23:30 UTC on the 31st is already the 1st an hour east of UTC; the
    // label stays with the instant's UTC date, as every other label here does.
    expect(formatDayMonth("2026-07-31T23:30:00.000Z")).toBe("31 Jul");
  });

  it("falls back to the dash for nothing or nonsense", () => {
    for (const bad of [null, "", "not a date"]) {
      expect(formatDayMonth(bad)).toBe(EM_DASH);
      expect(formatMonthShort(bad)).toBe(EM_DASH);
      expect(formatMonthYear(bad)).toBe(EM_DASH);
    }
  });
});

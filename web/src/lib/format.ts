/**
 * Deterministic display helpers.
 *
 * Every function takes the reference instant as an argument. Nothing here
 * reads the computer clock, so a relative label is reproducible in a test and
 * identical across the fixture session.
 */

import { dateKeyIn, endOfDateIn, timeOfDayIn } from "@/lib/zoned-time";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export const EM_DASH = "—";

/** Counts Unicode code points, matching the callable's text limits. */
export function codePointLength(value: string): number {
  return Array.from(value).length;
}

function toMillis(iso: string | null): number | null {
  if (!iso) {
    return null;
  }

  const millis = Date.parse(iso);
  return Number.isNaN(millis) ? null : millis;
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** "3 hours", "8 days" — the magnitude only, with no direction or deadline. */
export function formatDuration(millis: number): string {
  const absolute = Math.abs(millis);

  if (absolute < MINUTE) {
    return "moments";
  }
  if (absolute < HOUR) {
    return plural(Math.floor(absolute / MINUTE), "minute");
  }
  if (absolute < DAY) {
    return plural(Math.floor(absolute / HOUR), "hour");
  }

  return plural(Math.floor(absolute / DAY), "day");
}

export function formatRelative(iso: string | null, now: string): string {
  const then = toMillis(iso);
  const reference = toMillis(now);

  if (then === null || reference === null) {
    return EM_DASH;
  }

  const delta = then - reference;

  if (Math.abs(delta) < MINUTE) {
    return "just now";
  }

  return delta < 0
    ? `${formatDuration(delta)} ago`
    : `in ${formatDuration(delta)}`;
}

/**
 * "07 Aug 2026". With a time zone, the date the instant falls on there;
 * without one, the UTC date.
 */
export function formatAbsolute(iso: string | null, timeZone?: string): string {
  const millis = toMillis(iso);

  if (millis === null) {
    return EM_DASH;
  }

  const [year, month, day] = (timeZone ? dateKeyIn(millis, timeZone) : new Date(millis).toISOString().slice(0, 10))
    .split("-")
    .map(Number);

  return `${String(day).padStart(2, "0")} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** "07 Aug 2026, 14:05", on the zone's clock when one is given, else UTC. */
export function formatDayAndTime(iso: string | null, timeZone?: string): string {
  const millis = toMillis(iso);

  if (millis === null) {
    return EM_DASH;
  }

  const time = timeOfDayIn(millis, timeZone ?? "UTC");
  return `${formatAbsolute(iso, timeZone)}, ${time}`;
}

/** `YYYY-MM-DD`, for an `<input type="date">` value. */
export function formatIsoDateInput(iso: string | null): string {
  const millis = toMillis(iso);

  if (millis === null) {
    return "";
  }

  return new Date(millis).toISOString().slice(0, 10);
}

/**
 * A canonical ISO instant for a date the operator picked.
 *
 * A date input is a calendar date in the CRM's time zone. Its end-of-day
 * instant lets a same-day follow-up survive the delay between reading a
 * customer and reaching the callable. A past date remains past, so the server
 * can reject it.
 */
export function dueDateToIso(dateInput: string, timeZone: string): string {
  return endOfDateIn(dateInput, timeZone);
}

export function displayNameFor(
  displayName: string | null,
  currentEmail: string | null,
): string {
  const name = displayName?.trim();
  if (name) {
    return name;
  }

  const email = currentEmail?.trim();
  if (email) {
    return email;
  }

  return "Unnamed signup";
}

export function initialsFor(label: string): string {
  const words = label
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);

  if (words.length === 0) {
    return "?";
  }

  const first = words[0]?.[0] ?? "";
  const second = words.length > 1 ? (words.at(-1)?.[0] ?? "") : "";

  return (first + second).toUpperCase();
}

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "18 Aug" — a compact axis tick, with no year to repeat twelve times. */
export function formatDayMonth(iso: string | null): string {
  const millis = toMillis(iso);

  if (millis === null) {
    return EM_DASH;
  }

  const date = new Date(millis);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** "Aug" — the month alone, for a six-column axis. */
export function formatMonthShort(iso: string | null): string {
  const millis = toMillis(iso);

  if (millis === null) {
    return EM_DASH;
  }

  return MONTHS[new Date(millis).getUTCMonth()] ?? EM_DASH;
}

/** "August 2026" — the month spelled out, for a tooltip that has the room. */
export function formatMonthYear(iso: string | null): string {
  const millis = toMillis(iso);

  if (millis === null) {
    return EM_DASH;
  }

  const date = new Date(millis);
  return `${MONTHS_LONG[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/**
 * Calendar days in the CRM's configured time zone.
 *
 * The server keeps its days (the attention list's "today", the daily stats,
 * the morning wake-up) in one IANA time zone from the functions config, and
 * sends it on the session. Every day boundary on screen goes through here with
 * that zone, so "since yesterday" means the same day on both sides, whatever
 * zone the browser happens to be in.
 *
 * Built on `Intl.DateTimeFormat`, which knows every zone's daylight-saving
 * rules. Arithmetic on days is on calendar dates (`YYYY-MM-DD`), never on
 * 24-hour steps, so a day that contains a clock change still begins at local
 * midnight.
 *
 * Pure: every function takes its instant and its zone as arguments.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function partsAt(utcMs: number, timeZone: string): Parts {
  const values: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(utcMs))) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return {
    year: values.year ?? 1970,
    month: (values.month ?? 1) - 1,
    day: values.day ?? 1,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}

/** How far the zone's wall clock is ahead of UTC at an instant, in milliseconds. */
function offsetAt(utcMs: number, timeZone: string): number {
  const p = partsAt(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month, p.day, p.hour, p.minute, p.second);
  return asUtc - (utcMs - (utcMs % 1000 + 1000) % 1000);
}

/** The instant a wall-clock time in the zone happens. */
function wallClockToUtc(localMs: number, timeZone: string): number {
  const first = localMs - offsetAt(localMs, timeZone);
  return localMs - offsetAt(first, timeZone);
}

function toMillis(instant: string | number): number {
  const millis = typeof instant === "number" ? instant : Date.parse(instant);
  if (Number.isNaN(millis)) {
    throw new Error("Expected a valid ISO timestamp.");
  }
  return millis;
}

function parseDateKey(date: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new Error("Expected a calendar date in the form YYYY-MM-DD.");
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month || check.getUTCDate() !== day) {
    throw new Error("Expected a calendar date in the form YYYY-MM-DD.");
  }
  return { year, month, day };
}

function formatDateKey(year: number, month: number, day: number): string {
  const shifted = new Date(Date.UTC(year, month, day));
  return `${String(shifted.getUTCFullYear()).padStart(4, "0")}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

/** The zone the browser runs in: the fallback when no zone is configured. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** True for a zone name `Intl` accepts. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** `YYYY-MM-DD`: the calendar date an instant falls on in the zone. */
export function dateKeyIn(instant: string | number, timeZone: string): string {
  const p = partsAt(toMillis(instant), timeZone);
  return formatDateKey(p.year, p.month, p.day);
}

/** `HH:MM` on the zone's 24-hour clock. */
export function timeOfDayIn(instant: string | number, timeZone: string): string {
  const p = partsAt(toMillis(instant), timeZone);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

/** The first millisecond of a calendar date in the zone, as an ISO instant. */
export function startOfDateIn(date: string, timeZone: string): string {
  const { year, month, day } = parseDateKey(date);
  return new Date(wallClockToUtc(Date.UTC(year, month, day), timeZone)).toISOString();
}

/** The last millisecond of a calendar date in the zone, as an ISO instant. */
export function endOfDateIn(date: string, timeZone: string): string {
  const { year, month, day } = parseDateKey(date);
  const nextStart = wallClockToUtc(Date.UTC(year, month, day + 1), timeZone);
  return new Date(nextStart - 1).toISOString();
}

/** The day an instant falls on, as its first and last millisecond. */
export function dayBoundsIn(instant: string, timeZone: string): { start: string; end: string } {
  const date = dateKeyIn(instant, timeZone);
  return { start: startOfDateIn(date, timeZone), end: endOfDateIn(date, timeZone) };
}

/** The calendar date `days` after the one an instant falls on (negative for before). */
export function dateAfterDaysIn(instant: string, days: number, timeZone: string): string {
  const { year, month, day } = parseDateKey(dateKeyIn(instant, timeZone));
  return formatDateKey(year, month, day + days);
}

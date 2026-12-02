/**
 * Calendar days in the operator's timezone.
 *
 * "Today" is a local-day question: a follow-up due at 09:00 is due today
 * whatever UTC says, and the daily stats are keyed by the local date. Every
 * function takes the IANA zone as an argument (`config.timeZone`), and none
 * reads a clock.
 *
 * Each end of a day is computed from that day's own calendar date rather than
 * as today plus whole days, because a day with a clock change is 23 or 25
 * hours long.
 */

const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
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

function requireInstant(value: Date, field: string): number {
  const millis = value.getTime();
  if (!Number.isFinite(millis)) {
    throw new Error(`${field} must be a valid date`);
  }
  return millis;
}

/** How far the zone's wall clock is ahead of UTC at an instant, in milliseconds. */
export function zoneOffsetMsAt(utcMs: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(utcMs))) {
    if (part.type !== "literal") {
      parts[part.type] = Number(part.value);
    }
  }
  const wallMs = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  // Seconds only: the formatter drops milliseconds, so they are put back.
  return wallMs - (utcMs - (((utcMs % 1000) + 1000) % 1000));
}

/**
 * The instant a wall-clock time happened in the zone.
 *
 * Tried against the offsets in force a day either side, larger first, so an
 * hour that happens twice (clocks going back) resolves to the earlier
 * instant. A time that never happened (clocks going forward) resolves to the
 * moment the clocks jumped.
 */
function utcMsForLocal(localMs: number, timeZone: string): number {
  const offsets = [
    ...new Set([zoneOffsetMsAt(localMs - DAY_MS, timeZone), zoneOffsetMsAt(localMs + DAY_MS, timeZone)]),
  ].sort((a, b) => b - a);
  for (const offset of offsets) {
    const candidate = localMs - offset;
    if (zoneOffsetMsAt(candidate, timeZone) === offset) {
      return candidate;
    }
  }
  return localMs - Math.min(...offsets);
}

/**
 * The first and last millisecond of a calendar day in the zone, named by its
 * distance from the day `now` falls on: 0 is today, 1 tomorrow, -2 the day
 * before yesterday.
 */
export function calendarDay(
  now: Date,
  offsetDays: number,
  timeZone: string,
): { start: Date; end: Date } {
  const nowMs = requireInstant(now, "now");
  if (!Number.isInteger(offsetDays)) {
    throw new Error("offsetDays must be a whole number");
  }
  const local = new Date(nowMs + zoneOffsetMsAt(nowMs, timeZone));
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  // Date.UTC rolls the day over a month or year end, either way, by itself.
  const day = local.getUTCDate() + offsetDays;
  return {
    start: new Date(utcMsForLocal(Date.UTC(year, month, day, 0, 0, 0, 0), timeZone)),
    end: new Date(utcMsForLocal(Date.UTC(year, month, day, 23, 59, 59, 999), timeZone)),
  };
}

/** Today's two ends in the zone. */
export function dayBounds(now: Date, timeZone: string): { todayStart: Date; todayEnd: Date } {
  const today = calendarDay(now, 0, timeZone);
  return { todayStart: today.start, todayEnd: today.end };
}

/** The calendar date of an instant in the zone, as `YYYY-MM-DD`. */
export function dateKey(now: Date, timeZone: string): string {
  const nowMs = requireInstant(now, "now");
  return new Date(nowMs + zoneOffsetMsAt(nowMs, timeZone)).toISOString().slice(0, 10);
}

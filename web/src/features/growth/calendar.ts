/**
 * Calendar weeks and months for Growth's time series (complete periods only,
 * in the CRM's configured time zone).
 *
 * Weeks start on Monday at 00:00 local time; months on the 1st at 00:00.
 * Arithmetic is on calendar dates (`YYYY-MM-DD`), never on 7 x 24 hours, so a
 * week that contains a clock change still begins at local midnight.
 *
 * Pure: every function takes its instant and its zone as arguments.
 */

import { formatDayMonth, formatMonthShort, formatMonthYear } from "@/lib/format";
import { dateKeyIn, startOfDateIn } from "@/lib/zoned-time";

function parts(date: string): { year: number; month: number; day: number } {
  const [year, month, day] = date.split("-").map(Number);
  return { year: year ?? 0, month: (month ?? 1) - 1, day: day ?? 1 };
}

function format(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The calendar date (`YYYY-MM-DD`) an instant falls on in the zone. */
export function dateOf(ms: number, timeZone: string): string {
  return dateKeyIn(ms, timeZone);
}

/** A calendar date moved by whole days. */
export function addDays(date: string, days: number): string {
  const { year, month, day } = parts(date);
  return format(Date.UTC(year, month, day + days));
}

/** A calendar date moved by whole months, pinned to the 1st. */
export function addMonths(date: string, months: number): string {
  const { year, month } = parts(date);
  return format(Date.UTC(year, month + months, 1));
}

/** The Monday on or before a calendar date. */
export function mondayOf(date: string): string {
  const { year, month, day } = parts(date);
  const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

/** The 1st of the date's month. */
export function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** The instant a calendar date begins in the zone, in milliseconds. */
export function startMs(date: string, timeZone: string): number {
  return Date.parse(startOfDateIn(date, timeZone));
}

/** "17 Aug": the date itself, never shifted by a UTC conversion. */
export function dayMonthLabel(date: string): string {
  return formatDayMonth(`${date}T12:00:00.000Z`);
}

export function dayMonthYearLabel(date: string): string {
  return `${dayMonthLabel(date)} ${date.slice(0, 4)}`;
}

export function monthShortLabel(date: string): string {
  return formatMonthShort(`${date}T12:00:00.000Z`);
}

export function monthYearLabel(date: string): string {
  return formatMonthYear(`${date}T12:00:00.000Z`);
}

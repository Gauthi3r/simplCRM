/**
 * "Running by itself" on Home: one line per thing that runs without the
 * operator, each with a state and the reason in words.
 *
 * Three lines, all from the `status` read:
 * - **Firebase**: the customer records the projection keeps, and whether any
 *   has gone more than a day without an update (the daily refresh stopped).
 * - **Stripe**: connected or not tracked, with the live subscription count
 *   when revenue has been read.
 * - **Your agent**: today's morning wake-up.
 *
 * A failed read makes every line `unknown`, never healthy. A line that is
 * still loading says so.
 *
 * States:
 * - `healthy`  green dot: running as it should.
 * - `pending`  grey dot: nothing has happened yet and that is expected (the
 *              wake-up before its hour, a run under way).
 * - `warning`  amber: needs a look (off, not set up, not connected).
 * - `danger`   red: something failed.
 * - `unknown`  grey: the read failed, so the page cannot say.
 * - `loading`  grey: not read yet.
 *
 * Pure: takes the views and the time zone, reads no clock.
 */

import { countPhrase, type Tone } from "@/components/page";
import type { RevenueView, SourceStatus, StatusView } from "@/lib/types";
import { timeOfDayIn } from "@/lib/zoned-time";

export type RunningState = "healthy" | "pending" | "warning" | "danger" | "unknown" | "loading";

export type RunningLine = {
  key: "firebase" | "stripe" | "agent";
  label: string;
  state: RunningState;
  detail: string;
};

/** One query's outcome, as the line needs it. */
export type SourceRead<T> = { data: T | undefined; isError: boolean };

const TONE: Record<RunningState, Tone> = {
  healthy: "healthy",
  pending: "neutral",
  warning: "warning",
  danger: "danger",
  unknown: "neutral",
  loading: "neutral",
};

export function toneFor(state: RunningState): Tone {
  return TONE[state];
}

function notRead<T>(read: SourceRead<T>): Pick<RunningLine, "state" | "detail"> | null {
  if (read.isError) return { state: "unknown", detail: "Unknown, it could not be read" };
  if (read.data === undefined) return { state: "loading", detail: "Checking" };
  return null;
}

/** `{ hour, minute }` of a daily cron such as `0 9 * * *`, or null for anything else. */
export function dailyCronTime(schedule: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(schedule.trim());
  if (!match) return null;
  const minute = Number(match[1]);
  const hour = Number(match[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

function clock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Whether the status lists a source as connected. Absent reads as not connected. */
export function isSourceConnected(view: StatusView, source: SourceStatus["source"]): boolean {
  return view.sources.some((entry) => entry.source === source && entry.status === "connected");
}

// ---------- Firebase: the customer records ----------

export function firebaseLine(read: SourceRead<StatusView>): RunningLine {
  const base = { key: "firebase" as const, label: "Firebase" };
  const missing = notRead(read);
  if (missing) return { ...base, ...missing };
  const { projection } = read.data as StatusView;
  const records = countPhrase(projection.projectionCount, "record", "records");
  if (projection.staleProjectionCount > 0) {
    return {
      ...base,
      state: "warning",
      detail: `${records}, ${projection.staleProjectionCount} not updated for over a day`,
    };
  }
  return { ...base, state: "healthy", detail: records };
}

// ---------- Stripe ----------

export function stripeLine(
  read: SourceRead<StatusView>,
  revenue: RevenueView | null | undefined,
): RunningLine {
  const base = { key: "stripe" as const, label: "Stripe" };
  const missing = notRead(read);
  if (missing) return { ...base, ...missing };
  if (!isSourceConnected(read.data as StatusView, "stripe")) {
    return { ...base, state: "warning", detail: "Not connected, so payments are not tracked" };
  }
  if (!revenue) return { ...base, state: "healthy", detail: "Connected" };
  return {
    ...base,
    state: "healthy",
    detail: countPhrase(revenue.subscriptions, "subscription", "subscriptions"),
  };
}

// ---------- the morning wake-up ----------

function wakeUpState(view: StatusView, timeZone: string): Pick<RunningLine, "state" | "detail"> {
  const { wakeUp } = view;
  if (!wakeUp.enabled) return { state: "warning", detail: "The morning wake-up is off" };

  const today = wakeUp.today;
  if (today === null) {
    const time = dailyCronTime(wakeUp.schedule);
    if (time === null) return { state: "pending", detail: "Not run yet today" };
    const [hours, minutes] = timeOfDayIn(view.asOf, timeZone).split(":").map(Number);
    const nowMinutes = (hours ?? 0) * 60 + (minutes ?? 0);
    // A quarter of an hour's grace: a run that is a little late is not a fault.
    return nowMinutes < time.hour * 60 + time.minute + 15
      ? { state: "pending", detail: `Wakes at ${clock(time.hour, time.minute)}` }
      : { state: "warning", detail: "Has not run today" };
  }

  const at = today.at === null ? "" : ` at ${timeOfDayIn(today.at, timeZone)}`;
  switch (today.outcome) {
    case "sent": {
      const sent =
        today.items < today.total
          ? `${today.items} of ${today.total} customers`
          : countPhrase(today.items, "customer", "customers");
      return { state: "healthy", detail: `Woken${at} with ${sent}` };
    }
    case "empty":
      return { state: "healthy", detail: "Nobody needed it today" };
    case "sending":
      return { state: "pending", detail: "Waking now" };
    case "failed":
      return { state: "danger", detail: `The wake-up failed${at}` };
    case "unknown":
      return { state: "warning", detail: "No clear answer from the webhook, check it ran" };
    case "not_configured":
      return { state: "warning", detail: "No webhook is set up" };
    case "list_failed":
      return { state: "danger", detail: "The list could not be built, so nothing was sent" };
    default:
      return { state: "warning", detail: "An outcome this page does not know" };
  }
}

export function agentLine(read: SourceRead<StatusView>, timeZone: string): RunningLine {
  const base = { key: "agent" as const, label: "Your Agent" };
  const missing = notRead(read);
  if (missing) return { ...base, ...missing };
  return { ...base, ...wakeUpState(read.data as StatusView, timeZone) };
}

/**
 * The card's quiet fact: "All healthy", or how many lines need a look.
 * Null while anything is still loading, so the summary never runs ahead of
 * the lines. A line that could not be read needs a look: it is not healthy.
 */
export function runningSummary(lines: readonly RunningLine[]): string | null {
  if (lines.some((line) => line.state === "loading")) return null;
  const toLook = lines.filter(
    (line) => line.state === "warning" || line.state === "danger" || line.state === "unknown",
  ).length;
  if (toLook === 0) return "All healthy";
  return `${toLook} ${toLook === 1 ? "needs" : "need"} a look`;
}

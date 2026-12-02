import { describe, expect, it } from "vitest";

import type { RevenueView, SourceStatus, StatusView, WakeUpStatusView } from "@/lib/types";

import { agentLine, dailyCronTime, firebaseLine, runningSummary, stripeLine } from "./running";

const TZ = "UTC";

function sources(stripe: SourceStatus["status"]): SourceStatus[] {
  return [
    { source: "firebase_auth", status: "connected", covers: "Every user." },
    { source: "activity", status: "connected", covers: "New documents." },
    { source: "stripe", status: stripe, covers: "Subscriptions." },
  ];
}

function status(overrides: Partial<StatusView> = {}, today: WakeUpStatusView | null = null): StatusView {
  return {
    asOf: "2026-11-25T14:00:00.000Z",
    dayKey: "2026-11-25",
    timeZone: TZ,
    wakeUp: { enabled: true, schedule: "0 9 * * *", today },
    projection: { projectionCount: 40, staleProjectionCount: 0, latestProjectionAt: "2026-11-25T13:52:00.000Z" },
    sources: sources("connected"),
    ...overrides,
  };
}

const read = (data: StatusView) => ({ data, isError: false });

describe("Running by Itself", () => {
  it("reads a daily cron as a time", () => {
    expect(dailyCronTime("0 9 * * *")).toEqual({ hour: 9, minute: 0 });
    expect(dailyCronTime("30 7 * * *")).toEqual({ hour: 7, minute: 30 });
    expect(dailyCronTime("0 9 * * 1-5")).toBeNull();
  });

  it("counts Firebase records and flags any not updated for a day", () => {
    expect(firebaseLine(read(status()))).toMatchObject({ state: "healthy", detail: "40 records" });
    expect(
      firebaseLine(read(status({ projection: { projectionCount: 40, staleProjectionCount: 3, latestProjectionAt: null } }))),
    ).toMatchObject({ state: "warning", detail: "40 records, 3 not updated for over a day" });
  });

  it("says when Stripe is not connected instead of reporting zero", () => {
    const revenue = { subscriptions: 18 } as RevenueView;
    expect(stripeLine(read(status()), revenue)).toMatchObject({ state: "healthy", detail: "18 subscriptions" });
    expect(stripeLine(read(status()), null)).toMatchObject({ state: "healthy", detail: "Connected" });
    expect(
      stripeLine(read(status({ sources: sources("not_connected") })), null),
    ).toMatchObject({ state: "warning", detail: "Not connected, so payments are not tracked" });
  });

  it("reports this morning's wake-up on the CRM's clock", () => {
    const sent = status({}, { date: "2026-11-25", outcome: "sent", items: 5, total: 5, at: "2026-11-25T09:00:03.000Z" });
    expect(agentLine(read(sent), TZ)).toMatchObject({ state: "healthy", detail: "Woken at 09:00 with 5 customers" });
    expect(agentLine(read(sent), "Asia/Tokyo").detail).toBe("Woken at 18:00 with 5 customers");

    const failed = status({}, { date: "2026-11-25", outcome: "failed", items: 5, total: 5, at: "2026-11-25T09:00:03.000Z" });
    expect(agentLine(read(failed), TZ).state).toBe("danger");

    const unset = status({}, { date: "2026-11-25", outcome: "not_configured", items: 0, total: 5, at: null });
    expect(agentLine(read(unset), TZ)).toMatchObject({ state: "warning", detail: "No webhook is set up" });

    const noList = status({}, { date: "2026-11-25", outcome: "list_failed", items: 0, total: 0, at: null });
    expect(agentLine(read(noList), TZ).state).toBe("danger");

    const unknownValue = status({}, { date: "2026-11-25", outcome: "other", items: 0, total: 0, at: null });
    expect(agentLine(read(unknownValue), TZ)).toMatchObject({ state: "warning", detail: "An outcome this page does not know" });
  });

  it("expects no record before the wake-up's hour, and warns after it", () => {
    const early = status({ asOf: "2026-11-25T08:30:00.000Z" });
    expect(agentLine(read(early), TZ)).toMatchObject({ state: "pending", detail: "Wakes at 09:00" });
    expect(agentLine(read(status()), TZ)).toMatchObject({ state: "warning", detail: "Has not run today" });
    expect(
      agentLine(read(status({ wakeUp: { enabled: false, schedule: "0 9 * * *", today: null } })), TZ),
    ).toMatchObject({ state: "warning", detail: "The morning wake-up is off" });
  });

  it("never reads a failed or pending read as healthy", () => {
    expect(firebaseLine({ data: undefined, isError: true }).state).toBe("unknown");
    expect(agentLine({ data: undefined, isError: false }, TZ).state).toBe("loading");
  });

  it("sums up the card only once every line is read", () => {
    const healthy = firebaseLine(read(status()));
    expect(runningSummary([healthy])).toBe("All healthy");
    expect(runningSummary([healthy, firebaseLine({ data: undefined, isError: false })])).toBeNull();
    expect(runningSummary([healthy, firebaseLine({ data: undefined, isError: true })])).toBe("1 needs a look");
  });
});

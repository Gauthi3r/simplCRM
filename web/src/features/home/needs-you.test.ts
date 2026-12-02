import { describe, expect, it } from "vitest";

import type { AttentionItem, TodayView } from "@/lib/types";

import { needsYouItems } from "./needs-you";

const AS_OF = "2026-08-23T09:00:00.000Z";

function item(overrides: Partial<AttentionItem> & Pick<AttentionItem, "itemId" | "kind">): AttentionItem {
  return {
    accountId: overrides.itemId,
    accountLabel: overrides.itemId,
    accountEmail: null,
    priority: "normal",
    reason: "Reason",
    occurredAt: null,
    dueAt: null,
    commercialState: "trial",
    productHealth: null,
    canComplete: false,
    followUpId: null,
    ...overrides,
  };
}

function view(groups: Partial<TodayView>): TodayView {
  return { asOf: AS_OF, needsYou: [], today: [], recent: [], ...groups };
}

describe("Needs You", () => {
  it("puts grace, overdue, gone quiet, today's follow-ups and trials in that order", () => {
    const items = needsYouItems(
      view({
        needsYou: [
          item({ itemId: "dormant", kind: "dormant_paying", occurredAt: "2026-08-01T09:00:00.000Z" }),
          item({ itemId: "overdue", kind: "follow_up", reason: "Call back about the export" }),
          item({ itemId: "grace", kind: "grace_period", dueAt: "2026-08-26T09:00:00.000Z" }),
        ],
        today: [
          item({ itemId: "trial", kind: "trial_ending", dueAt: "2026-08-25T09:00:00.000Z" }),
          item({ itemId: "due-today", kind: "follow_up", reason: "Send the guide" }),
        ],
        recent: [
          item({ itemId: "signup", kind: "new_signup" }),
          item({ itemId: "subscription", kind: "new_subscription" }),
        ],
      }),
    );

    expect(items.map((entry) => entry.id)).toEqual(["grace", "overdue", "dormant", "due-today", "trial"]);
    expect(items.map((entry) => entry.title)).toEqual([
      "Payment failed",
      "Follow-up overdue",
      "Gone quiet",
      "Follow-up today",
      "Trial ends in 2 days",
    ]);
    expect(items[0]).toMatchObject({
      href: "/customers/grace",
      action: "View",
      tone: "danger",
      accountId: "grace",
      detail: "grace · grace period ends in 3 days",
    });
    expect(items[1]?.detail).toBe("Call back about the export · overdue");
    expect(items[2]?.detail).toBe("dormant · paying, last active 22 days ago");
  });

  it("reads every group once per item", () => {
    const trial = item({ itemId: "trial", kind: "trial_ending", dueAt: "2026-08-24T09:00:00.000Z" });
    const items = needsYouItems(view({ needsYou: [trial], today: [trial], recent: [trial] }));
    expect(items.map((entry) => entry.id)).toEqual(["trial"]);
  });

  it("is empty before the list has loaded and when nothing needs attention", () => {
    expect(needsYouItems(undefined)).toEqual([]);
    expect(needsYouItems(view({}))).toEqual([]);
  });

  it("speaks of an ended trial in the past tense", () => {
    const items = needsYouItems(
      view({ today: [item({ itemId: "ended", kind: "trial_ending", dueAt: "2026-08-23T07:00:00.000Z" })] }),
    );
    expect(items.map((entry) => entry.title)).toEqual(["Trial ended 2 hours ago"]);
  });
});

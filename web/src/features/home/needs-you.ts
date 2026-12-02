/**
 * "Needs you" on Home: the attention list's items, in the order a person
 * would deal with them.
 *
 * 1. Payment failed, grace period running.
 * 2. Follow-ups overdue (the server's Needs you band).
 * 3. Paying customers who have gone quiet.
 * 4. Follow-ups due later today, then trials ending (the server's Today band).
 *
 * The same list the morning wake-up hands the agent (`crm_today`), on the
 * page for a glance. Items are read from every server group and de-duplicated
 * by `itemId`, because the server ranks a trial ending soon into the Today
 * band, not Needs you. Sign-ups and new subscriptions are in Latest, so they
 * are left out here.
 *
 * Nothing here says "late" beyond what the server already decided (overdue is
 * its verdict against its `asOf`). Read-only: a row opens the customer, where
 * a follow-up is completed.
 *
 * Pure: takes the view, reads no clock.
 */

import type { Tone } from "@/components/page";
import { formatRelative, EM_DASH } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { AttentionItem, TodayView } from "@/lib/types";

export type NeedsYouItem = {
  id: string;
  accountId: string;
  tone: Tone;
  title: string;
  detail: string;
  href: string;
  /** The visible verb at the end of the row. */
  action: "View";
};

type Group = "needsYou" | "today" | "recent";

/** Lower comes first. */
function rank(item: AttentionItem, group: Group): number | null {
  switch (item.kind) {
    case "grace_period":
      return 1;
    case "follow_up":
      return group === "needsYou" ? 2 : 4;
    case "dormant_paying":
      return 3;
    case "trial_ending":
      return 5;
    default:
      return null;
  }
}

function relative(iso: string | null, asOf: string): string | null {
  const text = formatRelative(iso, asOf);
  return text === EM_DASH ? null : text;
}

function describe(item: AttentionItem, overdue: boolean, asOf: string): NeedsYouItem {
  const base = { id: item.itemId, accountId: item.accountId, href: routes.customer(item.accountId), action: "View" as const };
  const name = item.accountLabel;

  switch (item.kind) {
    case "grace_period": {
      const ends = relative(item.dueAt, asOf);
      return {
        ...base,
        tone: "danger",
        title: "Payment failed",
        detail: ends === null ? name : `${name} · grace period ends ${ends}`,
      };
    }
    case "follow_up":
      return {
        ...base,
        tone: overdue ? "warning" : "neutral",
        title: overdue ? "Follow-up overdue" : "Follow-up today",
        detail: `${item.reason} · ${name}`,
      };
    case "dormant_paying": {
      const last = relative(item.occurredAt, asOf);
      return {
        ...base,
        tone: "warning",
        title: "Gone quiet",
        detail: last === null ? `${name} · paying, never active` : `${name} · paying, last active ${last}`,
      };
    }
    case "trial_ending": {
      const ends = relative(item.dueAt, asOf);
      // The page can sit open past the end: past tense then, not a promise
      // that has already expired.
      const title =
        ends === null
          ? "Trial ending"
          : ends.startsWith("in ")
            ? `Trial ends ${ends}`
            : `Trial ended ${ends}`;
      return { ...base, tone: "neutral", title, detail: name };
    }
    default:
      return { ...base, tone: "neutral", title: item.reason, detail: name };
  }
}

export function needsYouItems(today: TodayView | undefined): NeedsYouItem[] {
  if (!today) return [];

  const seen = new Set<string>();
  const ranked: Array<{ rank: number; order: number; item: NeedsYouItem }> = [];
  const groups: Group[] = ["needsYou", "today", "recent"];
  let order = 0;

  for (const group of groups) {
    for (const item of today[group]) {
      const position = rank(item, group);
      if (position === null || seen.has(item.itemId)) continue;
      seen.add(item.itemId);
      ranked.push({
        rank: position,
        order: order++,
        item: describe(item, group === "needsYou", today.asOf),
      });
    }
  }

  // Stable within a rank: the server already ordered each group.
  ranked.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return ranked.map((entry) => entry.item);
}

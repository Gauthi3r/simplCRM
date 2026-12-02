/**
 * "Latest" on Home: one feed of sign-ups and first paid activations, newest
 * first.
 *
 * Built from the customer list, like the stat cards above it, so a row and
 * the count it belongs to come from the same response. Each event is a date
 * an account carries as a fact about itself: the Auth creation time and the
 * first paid activation. Nothing is inferred: an account with no such date
 * has no such row.
 *
 * Pure: takes `asOf` and the time zone, reads no clock.
 */

import type { PillTone } from "@/components/page";
import { displayNameFor } from "@/lib/format";
import { formatPlanShort } from "@/lib/money";
import type { CustomerListItem } from "@/lib/types";
import { timeOfDayIn } from "@/lib/zoned-time";

import { dayKeyIn, daysBetweenKeys, shortDayLabel } from "./home-figures";

export type FeedKind = "signup" | "subscription";

export type FeedFilter = "all" | "signups" | "subscriptions";

export const FEED_FILTERS: ReadonlyArray<{ id: FeedFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "signups", label: "Sign-ups" },
  { id: "subscriptions", label: "Subscriptions" },
];

export type FeedEvent = {
  /** `kind:accountId`, unique: an account has at most one of each. */
  id: string;
  kind: FeedKind;
  accountId: string;
  at: string;
  name: string;
  /** The address, or "No email" when the account has none. */
  email: string;
  pill: string;
  pillTone: PillTone;
  /** Where a sign-up came from, how long a subscription took. Empty when unknown. */
  context: string;
};

/** Newest first; on the same instant, the later step of the journey first. */
const KIND_RANK: Record<FeedKind, number> = { subscription: 0, signup: 1 };

/** "Same day as sign-up", "1 day after sign-up", "14 days after sign-up". */
function afterSignup(customer: CustomerListItem, at: string, timeZone: string): string {
  const from = dayKeyIn(customer.createdAt, timeZone);
  const to = dayKeyIn(at, timeZone);
  if (from === null || to === null) return "";
  const days = daysBetweenKeys(from, to);
  if (days <= 0) return "Same day as sign-up";
  return `${days} ${days === 1 ? "day" : "days"} after sign-up`;
}

function validInstant(iso: string | null): iso is string {
  return iso !== null && !Number.isNaN(Date.parse(iso));
}

export function latestFeed(customers: readonly CustomerListItem[], timeZone: string): FeedEvent[] {
  const events: FeedEvent[] = [];

  for (const customer of customers) {
    const base = {
      accountId: customer.accountId,
      name: displayNameFor(customer.displayName, customer.currentEmail),
      email: customer.currentEmail ?? "No email",
    };

    if (validInstant(customer.createdAt)) {
      events.push({
        ...base,
        id: `signup:${customer.accountId}`,
        kind: "signup",
        at: customer.createdAt,
        pill: "Signed Up",
        pillTone: "outline",
        context: customer.source ?? "",
      });
    }

    if (validInstant(customer.subscriptionActivatedAt)) {
      events.push({
        ...base,
        id: `subscription:${customer.accountId}`,
        kind: "subscription",
        at: customer.subscriptionActivatedAt,
        pill: customer.plan ? `Subscribed · ${formatPlanShort(customer.plan)}` : "Subscribed",
        pillTone: "paying",
        context: afterSignup(customer, customer.subscriptionActivatedAt, timeZone),
      });
    }
  }

  return events.toSorted((a, b) => {
    const byTime = Date.parse(b.at) - Date.parse(a.at);
    if (byTime !== 0) return byTime;
    const byKind = KIND_RANK[a.kind] - KIND_RANK[b.kind];
    if (byKind !== 0) return byKind;
    return a.name.localeCompare(b.name);
  });
}

export function filterFeed(events: readonly FeedEvent[], filter: FeedFilter): FeedEvent[] {
  if (filter === "signups") return events.filter((event) => event.kind === "signup");
  if (filter === "subscriptions") return events.filter((event) => event.kind === "subscription");
  return [...events];
}

/**
 * When a row happened, the way a person says it: "08:42" today, "Yesterday",
 * the weekday within the week ("Sat"), then the date ("16 Aug"). Days and
 * clock in the CRM's time zone.
 */
export function whenLabel(at: string, asOf: string, timeZone: string): string {
  const day = dayKeyIn(at, timeZone);
  const today = dayKeyIn(asOf, timeZone);
  if (day === null || today === null) return "";
  const ago = daysBetweenKeys(day, today);
  // Ahead of `asOf` by a moment: another machine's clock, so it is today.
  if (ago <= 0) return timeOfDayIn(at, timeZone);
  if (ago === 1) return "Yesterday";
  const label = shortDayLabel(day);
  if (ago < 7) return label.slice(0, 3);
  return label.slice(4);
}

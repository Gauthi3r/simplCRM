/** Test-only builder for customer list rows. */

import type { CustomerListItem } from "@/lib/types";

let next = 0;

export function customer(overrides: Partial<CustomerListItem> = {}): CustomerListItem {
  next += 1;
  return {
    accountId: `account-${next}`,
    displayName: `Person ${next}`,
    currentEmail: `person${next}@example.com`,
    emailAliases: [],
    commercialState: "signup",
    commercialEndsAt: null,
    plan: null,
    productHealth: null,
    firstActivityAt: null,
    lastActivityAt: null,
    activityCount: null,
    recentActivityCount: null,
    createdAt: null,
    subscriptionActivatedAt: null,
    source: null,
    trialStartedAt: null,
    followUpDueAt: null,
    followUpCount: 0,
    ...overrides,
  };
}

/**
 * Stable CRM domain types.
 *
 * Timestamps are Firestore `Timestamp` values because the projection is
 * written server-side and no browser-supplied time is ever trusted; the pure
 * derivations in `./health` and `./billing` work on `Date` instead.
 */

import type { Timestamp } from "firebase-admin/firestore";

/**
 * The projection's shape version. The projection is replace-written on every
 * refresh, so a bump is a marker for readers rather than a migration step:
 * the next daily rebuild rewrites every record.
 */
export const CRM_PROJECTION_VERSION = 1;

export type CrmCommercialState = "signup" | "trial" | "paying" | "grace_period" | "lapsed";

/**
 * How recently the user did something in the product, from the configured
 * activity sources. Null on an account when no source is configured: health
 * is then not tracked, which is not the same as `never_active`.
 */
export type CrmProductHealth = "never_active" | "active" | "quiet" | "dormant";

/** The subscription plan an account is on, from Stripe. */
export type CrmPlan = {
  /** Minor units per billing interval, after quantity, before discounts. */
  amount: number;
  /** ISO 4217, lower case. */
  currency: string;
  interval: "day" | "week" | "month" | "year";
  /** The product's name, or the price's nickname, or null when Stripe has neither. */
  name: string | null;
};

export type CrmAccount = {
  /** The Firebase Auth uid. */
  accountId: string;
  currentEmail: string | null;
  /**
   * Every address the account has been known by, current first. An address
   * the user moved off is kept, because notes and email threads may still
   * name it.
   */
  emailAliases: string[];
  displayName: string | null;
  commercialState: CrmCommercialState;
  /**
   * When the current commercial position runs out: the trial end, or the
   * paid period's end. Null for signup, grace period and lapsed.
   */
  commercialEndsAt: Timestamp | null;
  /**
   * The first known transition into a paid subscription. A fact about the
   * relationship rather than the current subscription, so it survives a lapse.
   */
  subscriptionActivatedAt: Timestamp | null;
  /** The most recent Stripe trial's dates, kept after it ends. */
  trialStartedAt: Timestamp | null;
  trialEndsAt: Timestamp | null;
  plan: CrmPlan | null;
  productHealth: CrmProductHealth | null;
  firstActivityAt: Timestamp | null;
  lastActivityAt: Timestamp | null;
  /** Null when no activity source is configured. */
  activityCount: number | null;
  /** In the last 30 days. Null when no activity source is configured. */
  recentActivityCount: number | null;
  authCreatedAt: Timestamp | null;
  lastSignedInAt: Timestamp | null;
  /** Where the user came from, from the configured profile field. */
  source: string | null;
  stripeCustomerId: string | null;
  projectedAt: Timestamp;
  projectionVersion: number;
};

export type CrmHealthConfig = {
  activeThroughDays: number;
  quietThroughDays: number;
};

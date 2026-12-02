/**
 * The CRM's own health, for the web app's Home and the `crm_status` tool:
 * how fresh the projection is, whether today's wake-up ran, and which data
 * sources this deployment reads.
 *
 * The source list is what lets an agent tell "none" from "not tracked". With
 * no activity source configured, a customer with no activity is unknown, not
 * inactive; with Stripe off, nobody is paying as far as the CRM knows, which
 * is not the same as nobody paying. Both are stated here from the
 * configuration, so the statement cannot drift from what is deployed.
 */

import { getFirestore, Timestamp } from "firebase-admin/firestore";

import type {
  CrmProjectionStatusView,
  CrmSourceStatus,
  CrmStatusView,
  CrmWakeUpOutcome,
  CrmWakeUpStatusView,
} from "./api-types";
import { dateKey } from "./time";
import { CRM_WAKE_UPS_COLLECTION } from "./wake-up";

const WAKE_UP_OUTCOMES: readonly CrmWakeUpOutcome[] = [
  "sent",
  "failed",
  "unknown",
  "empty",
  "not_configured",
  "list_failed",
  "sending",
];

/** What the status needs to know about the deployment. */
export type CrmStatusConfig = {
  timeZone: string;
  usersCollection: string | null;
  /** The profile fields configured, by what the projection reads them for. */
  profileFields: { email?: string; displayName?: string; createdAt?: string; source?: string };
  activityCollections: readonly string[];
  stripeEnabled: boolean;
  /** Whether `crmStripeWebhook` is deployed. */
  stripeWebhook: boolean;
  wakeUp: { enabled: boolean; schedule: string };
};

export type CrmStatusStore = {
  status(now: Date): Promise<CrmStatusView>;
};

export type CrmStatusPorts = {
  projectionStatus(now: Date): Promise<CrmProjectionStatusView>;
  readWakeUp(date: string): Promise<Record<string, unknown> | null>;
};

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/** A stored wake-up record as the wire carries it. Pure. */
export function readWakeUpStatus(date: string, data: Record<string, unknown> | null): CrmWakeUpStatusView | null {
  if (data === null) {
    return null;
  }
  const outcome = WAKE_UP_OUTCOMES.find((candidate) => candidate === data.outcome) ?? "other";
  const at = data.at instanceof Timestamp ? data.at.toDate().toISOString() : null;
  return { date, outcome, items: count(data.items), total: count(data.total), at };
}

/**
 * What the profile document is read for, one phrase per configured field,
 * in the order the projection uses them.
 */
function profileUses(fields: CrmStatusConfig["profileFields"]): string[] {
  const uses: string[] = [];
  if (fields.displayName !== undefined) {
    uses.push(`display name ("${fields.displayName}", preferred over the Firebase Auth name)`);
  }
  if (fields.source !== undefined) {
    uses.push(`source ("${fields.source}")`);
  }
  if (fields.email !== undefined) {
    uses.push(`email address ("${fields.email}", only when Firebase Auth has none)`);
  }
  if (fields.createdAt !== undefined) {
    uses.push(`sign-up time ("${fields.createdAt}", only when Firebase Auth has none)`);
  }
  return uses;
}

function joinList(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function describeProfiles(config: CrmStatusConfig): string {
  if (config.usersCollection === null) {
    return "No profile collection is configured. Names, addresses and sign-up times come from Firebase Auth only, and sources are not tracked.";
  }
  const uses = profileUses(config.profileFields);
  return uses.length === 0
    ? `Profile documents in "${config.usersCollection}", but no field is configured, so nothing is read from them.`
    : `Profile documents in "${config.usersCollection}": ${joinList(uses)}.`;
}

/** The data sources, as configured. Pure. */
export function describeSources(config: CrmStatusConfig): CrmSourceStatus[] {
  return [
    {
      source: "firebase_auth",
      status: "connected",
      covers:
        "Every user: email address, display name, sign-up time and last sign-in. The operators who sign in to the CRM are users too, and are left out.",
    },
    {
      source: "user_profiles",
      status: config.usersCollection === null ? "not_connected" : "connected",
      covers: describeProfiles(config),
    },
    {
      source: "activity",
      status: config.activityCollections.length === 0 ? "not_connected" : "connected",
      covers:
        config.activityCollections.length === 0
          ? "No activity source is configured, so product health, activity counts and dormant payers are not tracked. Report them as unknown, never as zero."
          : `New documents in ${config.activityCollections.map((name) => `"${name}"`).join(", ")}: first and last activity, counts (all time and 30 days) and product health.`,
    },
    {
      source: "stripe",
      status: config.stripeEnabled ? "connected" : "not_connected",
      covers: config.stripeEnabled
        ? `Subscriptions, read-only: trial, paying, failed payment (grace period) and lapsed, the plan, and monthly recurring revenue. ${
            config.stripeWebhook
              ? "Changes arrive within seconds through the Stripe webhook."
              : "Read once a day by the morning refresh, so a change made today shows tomorrow."
          } Checkout sessions and abandoned checkouts are not tracked.`
        : "Stripe is not connected, so every account reads as signup and revenue is not tracked. Report billing as unknown, never as zero.",
    },
  ];
}

export function createStatusStore(ports: CrmStatusPorts, config: CrmStatusConfig): CrmStatusStore {
  return {
    async status(now) {
      const dayKey = dateKey(now, config.timeZone);
      const [projection, wakeUp] = await Promise.all([ports.projectionStatus(now), ports.readWakeUp(dayKey)]);
      return {
        asOf: now.toISOString(),
        dayKey,
        timeZone: config.timeZone,
        projection: {
          projectionCount: projection.projectionCount,
          staleProjectionCount: projection.staleProjectionCount,
          latestProjectionAt: projection.latestProjectionAt,
        },
        wakeUp: {
          enabled: config.wakeUp.enabled,
          schedule: config.wakeUp.schedule,
          today: readWakeUpStatus(dayKey, wakeUp),
        },
        sources: describeSources(config),
      };
    },
  };
}

export function createProductionStatusStore(
  projectionStatus: CrmStatusPorts["projectionStatus"],
  config: CrmStatusConfig,
): CrmStatusStore {
  return createStatusStore(
    {
      projectionStatus,
      async readWakeUp(date) {
        const snapshot = await getFirestore().collection(CRM_WAKE_UPS_COLLECTION).doc(date).get();
        return snapshot.exists ? (snapshot.data() ?? {}) : null;
      },
    },
    config,
  );
}

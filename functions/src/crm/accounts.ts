/**
 * The customer projection: one `crmAccounts/{uid}` record per Firebase Auth
 * user, built from four sources.
 *
 * - **Firebase Auth** is the roster. A user exists in the CRM exactly while
 *   Auth has them, and Auth owns the email address and the sign-up time.
 *   Operators (`config.operatorEmails`) sign in to the web app through the
 *   same Auth, so they are users too; they are not customers, and no record
 *   is kept for them.
 * - **The profile document** (`config.users.collection`, keyed by uid) is
 *   optional enrichment: a display name, a fallback email and creation time,
 *   and a `source` string.
 * - **The activity sources** (`config.activity`) say how much the user does in
 *   the product. Each new document in a configured collection is one activity.
 * - **Stripe**, through the copy `./billing` keeps in `crmBilling/{uid}`.
 *
 * `buildCrmAccount` is pure: every source fact, the clock and the health
 * configuration arrive as arguments, so the projection is fully determined by
 * its inputs and testable in plain node. Source documents are untrusted, so
 * every value is coerced through a narrow helper rather than asserted.
 *
 * The projection is a derived read model, never a system of record: the daily
 * rebuild (`./backfill`) recomputes every record from source, which is what
 * repairs anything a trigger missed or counted twice.
 *
 * `getFirestore()` and `getAuth()` are resolved lazily inside the adapters.
 * `initializeApp()` runs in the body of `../index`, and imports evaluate
 * before it, so a module-level resolution would throw and would also make
 * this file unimportable from a pure unit test.
 */

import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp, type Firestore, type Query } from "firebase-admin/firestore";

import { CRM_BILLING_COLLECTION, deriveBilling, readBillingRecord, type DerivedBilling } from "./billing";
import { deriveProductHealth } from "./health";
import { CRM_PROJECTION_VERSION, type CrmAccount, type CrmHealthConfig } from "./types";

export const CRM_ACCOUNTS_COLLECTION = "crmAccounts";

/** "Recent" activity is the last 30 days. */
export const RECENT_ACTIVITY_WINDOW_MS = 30 * 86_400_000;

// ---------- configuration the projection needs ----------

export type CrmProfileFields = {
  email?: string;
  displayName?: string;
  createdAt?: string;
  source?: string;
};

export type CrmActivitySource = {
  collection: string;
  collectionGroup?: boolean;
  userIdField: string;
  timestampField: string;
};

export type CrmProjectionConfig = {
  users: { collection: string | null; fields: CrmProfileFields };
  /** The operators, who sign in through the same Auth and are never customers. */
  operatorEmails: readonly string[];
  activity: readonly CrmActivitySource[];
  health: CrmHealthConfig;
};

// ---------- source input shapes ----------

/** The subset of `UserRecord` the projection reads. */
export type AuthUserSnapshot = {
  email?: string;
  displayName?: string;
  metadata?: { creationTime?: string; lastSignInTime?: string };
};

/** What the activity sources say about one user. Null when none is configured. */
export type ActivitySummary = {
  firstActivityAt: Timestamp | null;
  lastActivityAt: Timestamp | null;
  activityCount: number;
  recentActivityCount: number;
};

// ---------- coercion of untrusted source values ----------

function trimmedString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function normalizeEmail(value: unknown): string | null {
  const trimmed = trimmedString(value);
  return trimmed === null ? null : trimmed.toLowerCase();
}

/**
 * Firestore Timestamp accepts 0001-01-01 through 9999-12-31. A JavaScript
 * Date can be finite and still outside that, and `Timestamp.fromDate` throws
 * rather than clamping, so one absurd source value would take down a whole
 * refresh instead of degrading a single field.
 */
const MIN_TIMESTAMP_MS = -62135596800000;
const MAX_TIMESTAMP_MS = 253402300799999;

export function timestampFromDate(date: Date | null): Timestamp | null {
  if (date === null) {
    return null;
  }
  const millis = date.getTime();
  if (Number.isNaN(millis) || millis < MIN_TIMESTAMP_MS || millis > MAX_TIMESTAMP_MS) {
    return null;
  }
  return Timestamp.fromDate(date);
}

/** A Timestamp, or a Date from a test or fixture. Anything else is null. */
export function timestampOrNull(value: unknown): Timestamp | null {
  if (value instanceof Timestamp) {
    return value;
  }
  if (value instanceof Date) {
    return timestampFromDate(value);
  }
  return null;
}

/** Firebase Auth metadata arrives as a UTC date string, not a Timestamp. */
function timestampFromDateString(value: unknown): Timestamp | null {
  const trimmed = trimmedString(value);
  return trimmed === null ? null : timestampFromDate(new Date(trimmed));
}

/** A dotted field path read from a plain object, own properties only. */
export function readFieldPath(data: Record<string, unknown> | null, path: string | undefined): unknown {
  if (data === null || path === undefined) {
    return undefined;
  }
  let current: unknown = data;
  for (const segment of path.split(".")) {
    if (typeof current !== "object" || current === null || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/**
 * The `source` string, held to a short slug-like shape: it is shown in the
 * portal and counted by the MCP tools, and the profile field is usually
 * client-written.
 */
const SOURCE_MAX_LENGTH = 60;
const SOURCE_SHAPE = /^[A-Za-z0-9][A-Za-z0-9 _.:/-]*$/;

export function sourceOf(value: unknown): string | null {
  const trimmed = trimmedString(value);
  if (trimmed === null || trimmed.length > SOURCE_MAX_LENGTH || !SOURCE_SHAPE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function plainRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// ---------- activity bounds ----------

/**
 * The out-of-order guard. Triggers do not arrive in event order, so a late
 * delivery must not move `firstActivityAt` later or drag `lastActivityAt`
 * back.
 */
export function mergeActivityBounds(
  current: { firstActivityAt: Timestamp | null; lastActivityAt: Timestamp | null },
  occurredAt: Timestamp,
): { firstActivityAt: Timestamp; lastActivityAt: Timestamp } {
  const firstActivityAt =
    current.firstActivityAt === null || occurredAt.toMillis() < current.firstActivityAt.toMillis()
      ? occurredAt
      : current.firstActivityAt;
  const lastActivityAt =
    current.lastActivityAt === null || occurredAt.toMillis() > current.lastActivityAt.toMillis()
      ? occurredAt
      : current.lastActivityAt;
  return { firstActivityAt, lastActivityAt };
}

// ---------- pure projection ----------

export function buildCrmAccount(args: {
  uid: string;
  authUser: AuthUserSnapshot;
  profile: Record<string, unknown> | null;
  profileFields: CrmProfileFields;
  previousEmailAliases: readonly string[];
  activity: ActivitySummary | null;
  billing: DerivedBilling;
  now: Timestamp;
  health: CrmHealthConfig;
}): CrmAccount {
  const { uid, authUser, profile, profileFields, activity, billing, now } = args;

  const authEmail = normalizeEmail(authUser.email);
  const profileEmail = normalizeEmail(readFieldPath(profile, profileFields.email));
  // Firebase Auth owns the account address. A profile field is usually
  // client-written, so it is the fallback, never the override.
  const currentEmail = authEmail ?? profileEmail;

  // An address the user has moved off stays on record: notes and email
  // threads written while it was current still name it.
  const aliases = new Set<string>();
  for (const alias of [...args.previousEmailAliases, profileEmail, authEmail]) {
    const normalized = normalizeEmail(alias);
    if (normalized !== null) {
      aliases.add(normalized);
    }
  }
  const historical = [...aliases].filter((alias) => alias !== currentEmail).sort();
  const emailAliases = currentEmail === null ? historical : [currentEmail, ...historical];

  const lastActivityAt = activity?.lastActivityAt ?? null;

  return {
    accountId: uid,
    currentEmail,
    emailAliases,
    displayName:
      trimmedString(readFieldPath(profile, profileFields.displayName)) ?? trimmedString(authUser.displayName),
    commercialState: billing.commercialState,
    commercialEndsAt: timestampFromDate(billing.commercialEndsAt),
    subscriptionActivatedAt: timestampFromDate(billing.subscriptionActivatedAt),
    trialStartedAt: timestampFromDate(billing.trialStartedAt),
    trialEndsAt: timestampFromDate(billing.trialEndsAt),
    plan: billing.plan,
    productHealth:
      activity === null
        ? null
        : deriveProductHealth({
            lastActivityAt: lastActivityAt === null ? null : lastActivityAt.toDate(),
            now: now.toDate(),
            config: args.health,
          }),
    firstActivityAt: activity?.firstActivityAt ?? null,
    lastActivityAt,
    activityCount: activity?.activityCount ?? null,
    recentActivityCount: activity?.recentActivityCount ?? null,
    authCreatedAt:
      timestampFromDateString(authUser.metadata?.creationTime) ??
      timestampOrNull(readFieldPath(profile, profileFields.createdAt)),
    lastSignedInAt: timestampFromDateString(authUser.metadata?.lastSignInTime),
    source: sourceOf(readFieldPath(profile, profileFields.source)),
    stripeCustomerId: billing.stripeCustomerId,
    projectedAt: now,
    projectionVersion: CRM_PROJECTION_VERSION,
  };
}

/**
 * Whether an Auth user is one of the operators. Matched on the Auth address
 * only, the one the operator gate checks; a profile field is client-written
 * and could otherwise hide a customer. Pure.
 */
export function isOperatorAccount(authUser: AuthUserSnapshot, operatorEmails: readonly string[]): boolean {
  const email = normalizeEmail(authUser.email);
  return email !== null && operatorEmails.some((operator) => normalizeEmail(operator) === email);
}

/** Whether an activity at `occurredAt` falls in the recent window ending `now`. Pure. */
export function isRecentActivity(occurredAt: Timestamp, now: Date): boolean {
  return occurredAt.toMillis() >= now.getTime() - RECENT_ACTIVITY_WINDOW_MS;
}

/** Whether a profile change touches a field the projection reads. Pure. */
export function profileChangeMatters(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  fields: CrmProfileFields,
): boolean {
  if ((before === null) !== (after === null)) {
    return true;
  }
  for (const path of Object.values(fields)) {
    if (path === undefined) {
      continue;
    }
    const left = readFieldPath(before, path);
    const right = readFieldPath(after, path);
    const same =
      left instanceof Timestamp && right instanceof Timestamp ? left.isEqual(right) : left === right;
    if (!same) {
      return true;
    }
  }
  return false;
}

// ---------- Firestore and Auth adapters ----------

function db(): Firestore {
  return getFirestore();
}

/**
 * Only a missing Auth user is an absent record. Every other Auth failure is a
 * real error and must not be mistaken for a deleted account, or a transient
 * outage would delete live projections.
 */
function isAuthUserNotFound(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "auth/user-not-found";
}

async function loadAuthUser(uid: string): Promise<AuthUserSnapshot | null> {
  try {
    const record = await getAuth().getUser(uid);
    return {
      email: record.email,
      displayName: record.displayName,
      metadata: {
        creationTime: record.metadata.creationTime,
        lastSignInTime: record.metadata.lastSignInTime,
      },
    };
  } catch (error) {
    if (isAuthUserNotFound(error)) {
      return null;
    }
    throw error;
  }
}

function previousAliasesOf(data: unknown): string[] {
  const value = plainRecord(data).emailAliases;
  return Array.isArray(value)
    ? value.map(normalizeEmail).filter((alias): alias is string => alias !== null)
    : [];
}

function sourceQuery(database: Firestore, source: CrmActivitySource, uid: string): Query {
  const base =
    source.collectionGroup === true
      ? database.collectionGroup(source.collection)
      : database.collection(source.collection);
  return base.where(source.userIdField, "==", uid);
}

async function boundary(query: Query, field: string, direction: "asc" | "desc"): Promise<Timestamp | null> {
  const snapshot = await query.orderBy(field, direction).limit(1).select(field).get();
  return snapshot.empty ? null : timestampOrNull(snapshot.docs[0].get(field));
}

/**
 * Counts and bounds across every configured source, read at projection time.
 *
 * Per source: two aggregation counts and two single-document reads. The
 * range count and the ordered reads need a composite index on
 * `(userIdField, timestampField)` in each direction, which the setup guide
 * lists; the equality count rides the automatic single-field index.
 */
export async function loadActivitySummary(
  database: Firestore,
  sources: readonly CrmActivitySource[],
  uid: string,
  now: Timestamp,
): Promise<ActivitySummary | null> {
  if (sources.length === 0) {
    return null;
  }
  const since = Timestamp.fromMillis(now.toMillis() - RECENT_ACTIVITY_WINDOW_MS);
  const perSource = await Promise.all(
    sources.map(async (source) => {
      const query = sourceQuery(database, source, uid);
      const [total, recent, first, last] = await Promise.all([
        query.count().get(),
        query.where(source.timestampField, ">=", since).count().get(),
        boundary(query, source.timestampField, "asc"),
        boundary(query, source.timestampField, "desc"),
      ]);
      return { total: total.data().count, recent: recent.data().count, first, last };
    }),
  );

  let summary: ActivitySummary = {
    firstActivityAt: null,
    lastActivityAt: null,
    activityCount: 0,
    recentActivityCount: 0,
  };
  for (const entry of perSource) {
    let bounds = { firstActivityAt: summary.firstActivityAt, lastActivityAt: summary.lastActivityAt };
    for (const instant of [entry.first, entry.last]) {
      if (instant !== null) {
        bounds = mergeActivityBounds(bounds, instant);
      }
    }
    summary = {
      ...bounds,
      activityCount: summary.activityCount + entry.total,
      recentActivityCount: summary.recentActivityCount + entry.recent,
    };
  }
  return summary;
}

export type CrmProjector = {
  /**
   * Rebuild one record from source. Resolves null, deleting what is stored,
   * when Auth has no such user (the record and the Stripe copy go) or when
   * the user is an operator (the record goes).
   */
  refreshAccount(uid: string): Promise<CrmAccount | null>;
  /**
   * Count one new activity without a full recount: the bounds move, the
   * total goes up by one, the 30-day count too when the activity falls in
   * it, and health is derived again. A record that does not
   * exist yet is built in full instead. A retried trigger may count twice;
   * the daily rebuild recounts from source.
   */
  recordActivity(args: { accountId: string; occurredAt: Timestamp; now: Date }): Promise<void>;
};

export function createCrmProjector(config: CrmProjectionConfig): CrmProjector {
  async function refreshAccount(uid: string): Promise<CrmAccount | null> {
    const database = db();
    const projectionRef = database.collection(CRM_ACCOUNTS_COLLECTION).doc(uid);
    const profileRef =
      config.users.collection === null ? null : database.collection(config.users.collection).doc(uid);

    const billingRef = database.collection(CRM_BILLING_COLLECTION).doc(uid);

    const [authUser, projectionSnap, profileSnap, billingSnap] = await Promise.all([
      loadAuthUser(uid),
      projectionRef.get(),
      profileRef === null ? Promise.resolve(null) : profileRef.get(),
      billingRef.get(),
    ]);

    if (authUser === null) {
      // The user has gone, so their Stripe copy goes with the record: an
      // erasure must not be undone by a copy left behind.
      await Promise.all([
        projectionSnap.exists ? projectionRef.delete() : null,
        billingSnap.exists ? billingRef.delete() : null,
      ]);
      return null;
    }
    if (isOperatorAccount(authUser, config.operatorEmails)) {
      if (projectionSnap.exists) {
        await projectionRef.delete();
      }
      return null;
    }

    // One instant for the counts and the projection, so "the last 30 days"
    // and `projectedAt` describe the same moment.
    const now = Timestamp.now();
    const account = buildCrmAccount({
      uid,
      authUser,
      profile: profileSnap?.exists === true ? plainRecord(profileSnap.data()) : null,
      profileFields: config.users.fields,
      previousEmailAliases: previousAliasesOf(projectionSnap.data()),
      activity: await loadActivitySummary(database, config.activity, uid, now),
      billing: deriveBilling(billingSnap.exists ? readBillingRecord(billingSnap.data()) : null),
      now,
      health: config.health,
    });
    await projectionRef.set(account, { merge: false });
    return account;
  }

  return {
    refreshAccount,

    async recordActivity({ accountId, occurredAt, now }) {
      const database = db();
      const ref = database.collection(CRM_ACCOUNTS_COLLECTION).doc(accountId);
      const updated = await database.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) {
          return false;
        }
        const data = plainRecord(snapshot.data());
        const bounds = mergeActivityBounds(
          {
            firstActivityAt: timestampOrNull(data.firstActivityAt),
            lastActivityAt: timestampOrNull(data.lastActivityAt),
          },
          occurredAt,
        );
        const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
        transaction.update(ref, {
          ...bounds,
          activityCount: count(data.activityCount) + 1,
          // The rebuild counts the last 30 days by the activity's own time, so
          // an imported or late document dated earlier is not recent here either.
          recentActivityCount: count(data.recentActivityCount) + (isRecentActivity(occurredAt, now) ? 1 : 0),
          productHealth: deriveProductHealth({
            lastActivityAt: bounds.lastActivityAt.toDate(),
            now,
            config: config.health,
          }),
        });
        return true;
      });
      // Outside the transaction: a full refresh reads Auth and several
      // queries, which do not belong in a retryable transaction body.
      if (!updated) {
        await refreshAccount(accountId);
      }
    },
  };
}

/**
 * The uid an activity document names, or null when it names none usable.
 * The value becomes a document id under `crmAccounts`, so a slash or an
 * over-long value is refused rather than interpolated.
 */
export function activityUidOf(value: unknown): string | null {
  const uid = trimmedString(value);
  if (uid === null || uid.length > 128 || uid.includes("/") || uid === "." || uid === "..") {
    return null;
  }
  return uid;
}

/**
 * When a new activity document says it happened: the configured
 * `timestampField` when it holds a usable Timestamp, and the trigger's event
 * time otherwise.
 *
 * The same field the daily rebuild counts and orders by, so the live count
 * and the morning recount agree. The field is the builder's own data, often
 * client-written; whatever it says, the rebuild would say the same the next
 * morning, so reading it here adds no trust the projection did not already
 * give it. Never the clock: a retry must land at the instant of the attempt
 * it repeats.
 */
export function activityTimestamp(fieldValue: unknown, eventTime: unknown): Timestamp {
  return timestampOrNull(fieldValue) ?? eventTimestamp(eventTime);
}

/** The CloudEvent time of a trigger, as a Timestamp. */
export function eventTimestamp(eventTime: unknown): Timestamp {
  if (typeof eventTime !== "string") {
    throw new Error("CRM activity event is missing its time");
  }
  const millis = Date.parse(eventTime);
  if (!Number.isFinite(millis)) {
    throw new Error("CRM activity event has an invalid time");
  }
  return Timestamp.fromMillis(millis);
}

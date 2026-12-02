/**
 * Commercial state from Stripe, read directly and never written.
 *
 * SimplCRM holds a restricted read-only Stripe key and keeps a copy of what
 * it read in `crmBilling/{uid}`: per Stripe customer tied to that user, the
 * customer's subscriptions, shaped down to the few fields the projection
 * needs. The projection (`./accounts`) derives the commercial state from that
 * copy with `deriveBilling`, which is pure and tested case by case.
 *
 * Two writers keep the copy current:
 *
 * - **The daily sync** (`syncAllStripeBilling`) lists every customer,
 *   subscription and product, maps customers to users, and replaces every
 *   `crmBilling` document. A document for a user who no longer has a Stripe
 *   customer is deleted. This is the source of truth; anything the webhook
 *   missed is repaired the next morning.
 * - **The optional webhook** (`crmStripeWebhook` in `../index`, deployed
 *   with `config.stripe.webhook`) re-reads one customer on
 *   `customer.subscription.*` and `invoice.payment_failed`, so a failed
 *   payment reaches the attention list within seconds.
 *
 * A customer is tied to a user by a metadata key holding the Firebase uid (on
 * the customer, or failing that on a subscription), or by email address,
 * whichever `config.stripe.match` says. A customer that maps to nobody is
 * skipped and counted, never guessed. So is one whose metadata names a uid
 * Firebase Auth does not have: Auth is the roster, and a copy kept for a
 * deleted user would bring back data that erasure removed.
 *
 * Mapping (`deriveBilling`): trialing is `trial`, active is `paying`,
 * past_due and unpaid are `grace_period`, a canceled or paused subscription
 * with nothing live is `lapsed`, and no subscription at all is `signup`.
 */

import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";

import type { CrmCommercialState, CrmPlan } from "./types";

export const CRM_BILLING_COLLECTION = "crmBilling";

// ---------- the shaped copy ----------

/** One subscription as stored. Instants are epoch milliseconds or null. */
export type BillingSubscription = {
  id: string;
  status: string;
  createdAt: number | null;
  startedAt: number | null;
  trialStartedAt: number | null;
  trialEndsAt: number | null;
  currentPeriodEndsAt: number | null;
  endedAt: number | null;
  plan: CrmPlan | null;
};

/** `crmBilling/{uid}`: the user's Stripe customers, by customer id. */
export type CrmBillingRecord = {
  customers: Record<string, { subscriptions: BillingSubscription[] }>;
};

export type DerivedBilling = {
  commercialState: CrmCommercialState;
  commercialEndsAt: Date | null;
  subscriptionActivatedAt: Date | null;
  trialStartedAt: Date | null;
  trialEndsAt: Date | null;
  plan: CrmPlan | null;
  stripeCustomerId: string | null;
};

export const NO_BILLING: DerivedBilling = {
  commercialState: "signup",
  commercialEndsAt: null,
  subscriptionActivatedAt: null,
  trialStartedAt: null,
  trialEndsAt: null,
  plan: null,
  stripeCustomerId: null,
};

/** Lower is more current. A live subscription always beats an ended one. */
const STATUS_RANK: Record<string, number> = {
  active: 0,
  trialing: 1,
  past_due: 2,
  unpaid: 2,
  paused: 3,
  canceled: 3,
};

/** Statuses that mean the customer was being billed for a paid period. */
const BILLED_STATUSES = new Set(["active", "past_due", "unpaid"]);

function rankOf(status: string): number {
  return STATUS_RANK[status] ?? 4;
}

function dateOrNull(millis: number | null): Date | null {
  return millis === null ? null : new Date(millis);
}

/**
 * When a subscription's first paid period began, or null if it never had one.
 *
 * A trial ends into the first paid period, so that is the trial's end when
 * there was a trial and the start otherwise. An ended subscription counts
 * only if it ended after that moment: one canceled during its trial never
 * paid.
 */
function paidFrom(subscription: BillingSubscription): number | null {
  const start = subscription.trialEndsAt ?? subscription.startedAt ?? subscription.createdAt;
  if (start === null) {
    return null;
  }
  if (BILLED_STATUSES.has(subscription.status)) {
    return start;
  }
  if (
    (subscription.status === "canceled" || subscription.status === "paused") &&
    subscription.endedAt !== null &&
    subscription.endedAt > start
  ) {
    return start;
  }
  return null;
}

/** The commercial facts for one user, from their stored Stripe copy. Pure. */
export function deriveBilling(record: CrmBillingRecord | null): DerivedBilling {
  if (record === null) {
    return NO_BILLING;
  }

  const all: Array<{ customerId: string; subscription: BillingSubscription }> = [];
  for (const customerId of Object.keys(record.customers).sort()) {
    for (const subscription of record.customers[customerId].subscriptions) {
      all.push({ customerId, subscription });
    }
  }
  const firstCustomerId = Object.keys(record.customers).sort()[0] ?? null;

  // Most current first: by status rank, then the newest, then the id, so the
  // choice never depends on the order Stripe listed them.
  const ordered = [...all].sort(
    (a, b) =>
      rankOf(a.subscription.status) - rankOf(b.subscription.status) ||
      (b.subscription.createdAt ?? 0) - (a.subscription.createdAt ?? 0) ||
      (a.subscription.id < b.subscription.id ? -1 : a.subscription.id > b.subscription.id ? 1 : 0),
  );

  let activatedAt: number | null = null;
  let latestTrial: BillingSubscription | null = null;
  for (const { subscription } of all) {
    const paid = paidFrom(subscription);
    if (paid !== null && (activatedAt === null || paid < activatedAt)) {
      activatedAt = paid;
    }
    if (
      subscription.trialStartedAt !== null &&
      (latestTrial === null || subscription.trialStartedAt > (latestTrial.trialStartedAt ?? 0))
    ) {
      latestTrial = subscription;
    }
  }

  const current = ordered[0] ?? null;
  const base = {
    subscriptionActivatedAt: dateOrNull(activatedAt),
    trialStartedAt: dateOrNull(latestTrial?.trialStartedAt ?? null),
    trialEndsAt: dateOrNull(latestTrial?.trialEndsAt ?? null),
  };

  if (current === null) {
    return { ...NO_BILLING, ...base, stripeCustomerId: firstCustomerId };
  }

  const { subscription, customerId } = current;
  switch (subscription.status) {
    case "active":
      return {
        ...base,
        commercialState: "paying",
        commercialEndsAt: dateOrNull(subscription.currentPeriodEndsAt),
        plan: subscription.plan,
        stripeCustomerId: customerId,
      };
    case "trialing":
      return {
        ...base,
        commercialState: "trial",
        commercialEndsAt: dateOrNull(subscription.trialEndsAt),
        plan: subscription.plan,
        stripeCustomerId: customerId,
      };
    case "past_due":
    case "unpaid":
      return {
        ...base,
        commercialState: "grace_period",
        commercialEndsAt: null,
        plan: subscription.plan,
        stripeCustomerId: customerId,
      };
    case "canceled":
    case "paused":
      return { ...base, commercialState: "lapsed", commercialEndsAt: null, plan: null, stripeCustomerId: customerId };
    default:
      // `incomplete` and `incomplete_expired`: the first payment never went
      // through, so the customer never started.
      return { ...NO_BILLING, ...base, stripeCustomerId: customerId };
  }
}

/** A stored document read back leniently: anything malformed is left out. Pure. */
export function readBillingRecord(data: unknown): CrmBillingRecord | null {
  const customers = record(record(data).customers);
  const out: CrmBillingRecord = { customers: {} };
  for (const [customerId, entry] of Object.entries(customers)) {
    const list = record(entry).subscriptions;
    if (!Array.isArray(list)) {
      continue;
    }
    out.customers[customerId] = {
      subscriptions: list.flatMap((raw) => {
        const value = record(raw);
        if (typeof value.id !== "string" || typeof value.status !== "string") {
          return [];
        }
        return [
          {
            id: value.id,
            status: value.status,
            createdAt: millisOrNull(value.createdAt),
            startedAt: millisOrNull(value.startedAt),
            trialStartedAt: millisOrNull(value.trialStartedAt),
            trialEndsAt: millisOrNull(value.trialEndsAt),
            currentPeriodEndsAt: millisOrNull(value.currentPeriodEndsAt),
            endedAt: millisOrNull(value.endedAt),
            plan: readPlan(value.plan),
          },
        ];
      }),
    };
  }
  return Object.keys(out.customers).length === 0 ? null : out;
}

// ---------- shaping what Stripe returns ----------

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function millisOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Stripe instants are Unix seconds. */
function secondsToMillis(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value * 1000 : null;
}

const INTERVALS: ReadonlyArray<CrmPlan["interval"]> = ["day", "week", "month", "year"];

function readPlan(value: unknown): CrmPlan | null {
  const plan = record(value);
  const interval = INTERVALS.find((candidate) => candidate === plan.interval);
  if (typeof plan.amount !== "number" || typeof plan.currency !== "string" || interval === undefined) {
    return null;
  }
  return {
    amount: plan.amount,
    currency: plan.currency,
    interval,
    name: typeof plan.name === "string" ? plan.name : null,
  };
}

/**
 * The plan of a subscription: its first item's price times quantity, with the
 * product's name when it was read and the price's nickname otherwise. A
 * metered or tiered price has no flat amount, so it gives no plan.
 */
function shapePlan(subscription: Record<string, unknown>, productNames: ReadonlyMap<string, string>): CrmPlan | null {
  const items = record(subscription.items).data;
  const first = record(Array.isArray(items) ? items[0] : undefined);
  const price = record(first.price);
  const recurring = record(price.recurring);
  const interval = INTERVALS.find((candidate) => candidate === recurring.interval);
  if (typeof price.unit_amount !== "number" || interval === undefined || typeof price.currency !== "string") {
    return null;
  }
  const quantity = typeof first.quantity === "number" ? first.quantity : 1;
  const productId = typeof price.product === "string" ? price.product : record(price.product).id;
  const name =
    (typeof productId === "string" ? productNames.get(productId) : undefined) ??
    (typeof price.nickname === "string" && price.nickname !== "" ? price.nickname : null);
  return { amount: price.unit_amount * quantity, currency: price.currency.toLowerCase(), interval, name };
}

/**
 * One Stripe subscription as stored. Newer API versions moved the period end
 * from the subscription to its items, so both places are read.
 */
export function shapeBillingSubscription(
  raw: unknown,
  productNames: ReadonlyMap<string, string>,
): BillingSubscription | null {
  const subscription = record(raw);
  if (typeof subscription.id !== "string" || typeof subscription.status !== "string") {
    return null;
  }
  const items = record(subscription.items).data;
  const firstItem = record(Array.isArray(items) ? items[0] : undefined);
  return {
    id: subscription.id,
    status: subscription.status,
    createdAt: secondsToMillis(subscription.created),
    startedAt: secondsToMillis(subscription.start_date),
    trialStartedAt: secondsToMillis(subscription.trial_start),
    trialEndsAt: secondsToMillis(subscription.trial_end),
    currentPeriodEndsAt:
      secondsToMillis(subscription.current_period_end) ?? secondsToMillis(firstItem.current_period_end),
    endedAt: secondsToMillis(subscription.ended_at),
    plan: shapePlan(subscription, productNames),
  };
}

function customerIdOf(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  }
  const id = record(value).id;
  return typeof id === "string" ? id : null;
}

export type StripeMatchConfig = {
  match: "metadata" | "email";
  metadataKey: string;
};

/**
 * The uid a Stripe customer belongs to, or null. With metadata matching the
 * customer's own metadata wins, then the first subscription that carries the
 * key. With email matching the customer's address is looked up.
 */
export async function resolveCustomerUid(args: {
  customer: unknown;
  subscriptions: readonly unknown[];
  match: StripeMatchConfig;
  uidForEmail(email: string): Promise<string | null>;
}): Promise<string | null> {
  const customer = record(args.customer);
  if (args.match.match === "metadata") {
    const candidates = [customer.metadata, ...args.subscriptions.map((subscription) => record(subscription).metadata)];
    for (const metadata of candidates) {
      const uid = record(metadata)[args.match.metadataKey];
      if (typeof uid === "string" && uid.trim() !== "" && !uid.includes("/")) {
        return uid.trim();
      }
    }
    return null;
  }
  const email = typeof customer.email === "string" ? customer.email.trim().toLowerCase() : "";
  return email === "" ? null : args.uidForEmail(email);
}

// ---------- reading Stripe ----------

type StripeList = { data: unknown[]; has_more: boolean };
type RequestOptions = { timeout: number; maxNetworkRetries: number };

/** The slice of the Stripe client SimplCRM reads. Structural, so tests can fake it. */
export type BillingStripeClient = {
  customers: {
    list(params: { limit: number; starting_after?: string }, options: RequestOptions): Promise<StripeList>;
    retrieve(id: string, params: undefined, options: RequestOptions): Promise<unknown>;
  };
  subscriptions: {
    list(
      params: { status: "all"; limit: number; customer?: string; starting_after?: string },
      options: RequestOptions,
    ): Promise<StripeList>;
  };
  products: {
    list(params: { limit: number; starting_after?: string }, options: RequestOptions): Promise<StripeList>;
  };
};

const PAGE = 100;
const REQUEST: RequestOptions = { timeout: 20_000, maxNetworkRetries: 2 };

async function listAll(
  list: (startingAfter: string | undefined) => Promise<StripeList>,
): Promise<unknown[]> {
  const all: unknown[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await list(startingAfter);
    all.push(...page.data);
    const lastId = record(page.data.at(-1)).id;
    if (!page.has_more || typeof lastId !== "string") {
      return all;
    }
    startingAfter = lastId;
  }
}

async function productNamesOf(stripe: BillingStripeClient): Promise<Map<string, string>> {
  const products = await listAll((startingAfter) =>
    stripe.products.list({ limit: PAGE, ...(startingAfter ? { starting_after: startingAfter } : {}) }, REQUEST),
  );
  const names = new Map<string, string>();
  for (const raw of products) {
    const product = record(raw);
    if (typeof product.id === "string" && typeof product.name === "string") {
      names.set(product.id, product.name);
    }
  }
  return names;
}

export type BillingSyncResult = {
  customers: number;
  matchedUsers: number;
  unmatchedCustomers: number;
  /** Customers whose metadata names a uid Firebase Auth does not have. Not stored. */
  customersWithoutUser: number;
};

/**
 * Every Stripe customer's subscriptions, grouped by the user they belong to.
 * Pure apart from the reads it is given.
 */
export async function collectStripeBilling(args: {
  stripe: BillingStripeClient;
  match: StripeMatchConfig;
  uidForEmail(email: string): Promise<string | null>;
  userExists(uid: string): Promise<boolean>;
}): Promise<{ byUid: Map<string, CrmBillingRecord>; result: BillingSyncResult }> {
  const { stripe } = args;
  const [customers, subscriptions, productNames] = await Promise.all([
    listAll((startingAfter) =>
      stripe.customers.list({ limit: PAGE, ...(startingAfter ? { starting_after: startingAfter } : {}) }, REQUEST),
    ),
    listAll((startingAfter) =>
      stripe.subscriptions.list(
        { status: "all", limit: PAGE, ...(startingAfter ? { starting_after: startingAfter } : {}) },
        REQUEST,
      ),
    ),
    productNamesOf(stripe),
  ]);

  const subscriptionsByCustomer = new Map<string, unknown[]>();
  for (const subscription of subscriptions) {
    const customerId = customerIdOf(record(subscription).customer);
    if (customerId !== null) {
      subscriptionsByCustomer.set(customerId, [...(subscriptionsByCustomer.get(customerId) ?? []), subscription]);
    }
  }

  const byUid = new Map<string, CrmBillingRecord>();
  let unmatched = 0;
  let withoutUser = 0;
  for (const customer of customers) {
    const customerId = customerIdOf(customer);
    if (customerId === null || record(customer).deleted === true) {
      continue;
    }
    const raw = subscriptionsByCustomer.get(customerId) ?? [];
    const uid = await resolveCustomerUid({
      customer,
      subscriptions: raw,
      match: args.match,
      uidForEmail: args.uidForEmail,
    });
    if (uid === null) {
      unmatched += 1;
      continue;
    }
    if (!(await args.userExists(uid))) {
      withoutUser += 1;
      continue;
    }
    const entry = byUid.get(uid) ?? { customers: {} };
    entry.customers[customerId] = {
      subscriptions: raw
        .map((subscription) => shapeBillingSubscription(subscription, productNames))
        .filter((subscription): subscription is BillingSubscription => subscription !== null),
    };
    byUid.set(uid, entry);
  }

  return {
    byUid,
    result: {
      customers: customers.length,
      matchedUsers: byUid.size,
      unmatchedCustomers: unmatched,
      customersWithoutUser: withoutUser,
    },
  };
}

/**
 * One Stripe customer re-read for the webhook: the user it belongs to and
 * its subscriptions as stored, or null when it is deleted, maps to nobody, or
 * names a user Firebase Auth does not have. Pure apart from the reads it is
 * given.
 */
export async function readStripeCustomer(args: {
  stripe: BillingStripeClient;
  match: StripeMatchConfig;
  customerId: string;
  uidForEmail(email: string): Promise<string | null>;
  userExists(uid: string): Promise<boolean>;
}): Promise<{ uid: string; subscriptions: BillingSubscription[] } | null> {
  const { stripe, customerId } = args;
  const customer = await stripe.customers.retrieve(customerId, undefined, REQUEST);
  if (record(customer).deleted === true) {
    return null;
  }
  const [subscriptions, productNames] = await Promise.all([
    listAll((startingAfter) =>
      stripe.subscriptions.list(
        { status: "all", limit: PAGE, customer: customerId, ...(startingAfter ? { starting_after: startingAfter } : {}) },
        REQUEST,
      ),
    ),
    productNamesOf(stripe),
  ]);
  const uid = await resolveCustomerUid({
    customer,
    subscriptions,
    match: args.match,
    uidForEmail: args.uidForEmail,
  });
  if (uid === null || !(await args.userExists(uid))) {
    return null;
  }
  return {
    uid,
    subscriptions: subscriptions
      .map((subscription) => shapeBillingSubscription(subscription, productNames))
      .filter((subscription): subscription is BillingSubscription => subscription !== null),
  };
}

// ---------- production adapters ----------

function db(): Firestore {
  return getFirestore();
}

function toStored(entry: CrmBillingRecord, now: Date): Record<string, unknown> {
  return { customers: entry.customers, syncedAt: Timestamp.fromDate(now) };
}

/** Whether Firebase Auth has a user with this uid. */
export async function authUserExists(uid: string): Promise<boolean> {
  try {
    await getAuth().getUser(uid);
    return true;
  } catch (error) {
    if ((error as { code?: unknown }).code === "auth/user-not-found") {
      return false;
    }
    throw error;
  }
}

/** The uid for an email, through Firebase Auth. Null when no user has it. */
export async function uidForEmailFromAuth(email: string): Promise<string | null> {
  try {
    return (await getAuth().getUserByEmail(email)).uid;
  } catch (error) {
    if ((error as { code?: unknown }).code === "auth/user-not-found") {
      return null;
    }
    throw error;
  }
}

/**
 * The daily sync: read every customer and replace every `crmBilling`
 * document. A document is kept only for a user Firebase Auth still has and
 * who still has a Stripe customer; every other one is deleted, which is how
 * the copy of an erased user that a webhook raced back in is removed again.
 * Users are listed once from Auth, so a large customer list costs no
 * per-customer Auth calls.
 */
export async function syncAllStripeBilling(args: {
  stripe: BillingStripeClient;
  match: StripeMatchConfig;
  now: Date;
}): Promise<BillingSyncResult> {
  const uids = new Set<string>();
  const emails = new Map<string, string>();
  let pageToken: string | undefined;
  do {
    const page = await getAuth().listUsers(1000, pageToken);
    for (const user of page.users) {
      uids.add(user.uid);
      if (user.email !== undefined) {
        emails.set(user.email.toLowerCase(), user.uid);
      }
    }
    pageToken = page.pageToken;
  } while (pageToken !== undefined);

  const { byUid, result } = await collectStripeBilling({
    stripe: args.stripe,
    match: args.match,
    uidForEmail: async (email) => emails.get(email) ?? null,
    userExists: async (uid) => uids.has(uid),
  });

  const collection = db().collection(CRM_BILLING_COLLECTION);
  const existing = await collection.listDocuments();
  const writer = db().bulkWriter();
  for (const [uid, entry] of byUid) {
    void writer.set(collection.doc(uid), toStored(entry, args.now));
  }
  for (const reference of existing) {
    if (!byUid.has(reference.id)) {
      void writer.delete(reference);
    }
  }
  await writer.close();
  return result;
}

/**
 * Re-read one Stripe customer and store it under its user. Returns the uid
 * it was stored under, or null when nothing was stored (see
 * `readStripeCustomer`). Used by the webhook; the projection refresh is the
 * caller's next step.
 */
export async function syncStripeCustomer(args: {
  stripe: BillingStripeClient;
  match: StripeMatchConfig;
  customerId: string;
  now: Date;
}): Promise<string | null> {
  const customer = await readStripeCustomer({
    stripe: args.stripe,
    match: args.match,
    customerId: args.customerId,
    uidForEmail: uidForEmailFromAuth,
    userExists: authUserExists,
  });
  if (customer === null) {
    return null;
  }
  // A merge write replaces this customer's entry and leaves any other
  // customer of the same user as the daily sync stored it.
  await db()
    .collection(CRM_BILLING_COLLECTION)
    .doc(customer.uid)
    .set(
      {
        customers: { [args.customerId]: { subscriptions: customer.subscriptions } },
        syncedAt: Timestamp.fromDate(args.now),
      },
      { merge: true },
    );
  return customer.uid;
}

/** The customer id a webhook event is about, for the event types SimplCRM handles. */
export function stripeEventCustomerId(event: unknown): string | null {
  const type = record(event).type;
  if (typeof type !== "string") {
    return null;
  }
  if (!type.startsWith("customer.subscription.") && type !== "invoice.payment_failed") {
    return null;
  }
  return customerIdOf(record(record(record(event).data).object).customer);
}

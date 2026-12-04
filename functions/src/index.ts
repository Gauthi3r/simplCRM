/**
 * SimplCRM's deployment shell: every Cloud Function it deploys, and nothing
 * else. What each one decides lives under `./crm`, dependency-injected and
 * unit tested; this file reads the configuration (`./runtime-config`), binds
 * secrets, and wires the production adapters together.
 *
 * Deployed as its own Functions codebase (`simplcrm` in `firebase.json`), so
 * `firebase deploy --only functions:simplcrm` never touches the host
 * project's other functions.
 *
 *   crmPortalApi        callable: the web app's one API
 *   crmMcp              HTTP: the MCP server and its OAuth endpoints
 *   crmOnUserCreated    Auth: build a new user's record
 *   crmOnUserDeleted    Auth: erase a deleted user's CRM data
 *   crmOnProfileWritten Firestore: refresh on a profile change (when configured)
 *   crmActivity-*       Firestore: one per activity source (when configured)
 *   crmDailyRefresh     scheduled: Stripe sync, rebuild, revenue, daily stats
 *   crmWakeUp           scheduled: the morning webhook (when enabled)
 *   crmStripeWebhook    HTTP: live Stripe updates (when `stripe.webhook` is on)
 *
 * `eraseCrmAccount` is exported for your own delete-account flow; see
 * `./crm/mutations`.
 */

// Must stay the first import: see ./global-options.
import "./global-options";

import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { logger } from "firebase-functions/v2";
import { defineSecret } from "firebase-functions/params";
import { onDocumentCreated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { onCall, onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import * as functionsV1 from "firebase-functions/v1";
import Stripe from "stripe";

import { configProblems } from "./config";
import { activityTimestamp, activityUidOf, createCrmProjector, profileChangeMatters } from "./crm/accounts";
import { dispatchCrmApi, type CrmApiDependencies } from "./crm/api";
import { createProductionBackfillDependencies, runCrmBackfill } from "./crm/backfill";
import { stripeEventCustomerId, syncAllStripeBilling, syncStripeCustomer, type BillingStripeClient } from "./crm/billing";
import { createProductionDailyStatsStore, recordCrmDailyStats } from "./crm/daily-stats";
import { handleMcpHttp } from "./crm/mcp-http";
import { createMcpConsentStore } from "./crm/mcp-oauth";
import { createProductionMcpOAuthStore } from "./crm/mcp-store";
import { createProductionCrmMutationStore, eraseCrmAccount } from "./crm/mutations";
import {
  createProductionRevenueStore,
  createStripeRevenuePorts,
  refreshCrmRevenue,
  runBestEffort,
  type RevenueStripeClient,
} from "./crm/revenue";
import { createProductionStatusStore } from "./crm/status";
import { createProductionCrmReadStore } from "./crm/store";
import { dateKey } from "./crm/time";
import { createProductionCrmWakeUpDependencies, runCrmWakeUp } from "./crm/wake-up";
import { config, emulatorTest } from "./runtime-config";

export { eraseCrmAccount };

// A deploy with the example configuration would ship a CRM nobody can sign
// in to, so the code refuses to load until `src/config.ts` is filled in. The
// end-to-end suite's own configuration is checked too, with its loopback
// origin allowed (`./emulator-config`).
const problems = configProblems(config, { allowLoopbackOrigin: emulatorTest });
if (problems.length > 0) {
  throw new Error(`SimplCRM: edit functions/src/config.ts first.\n- ${problems.join("\n- ")}`);
}

initializeApp();

// Each secret is declared only when the configuration uses it: a declared
// secret is one the Firebase CLI asks for at deploy, so declaring all four
// would make every deploy need every secret.
const stripeWebhookOn = config.stripe.enabled && config.stripe.webhook;
const STRIPE_API_KEY = config.stripe.enabled ? defineSecret("STRIPE_API_KEY") : null;
const STRIPE_WEBHOOK_SECRET = stripeWebhookOn ? defineSecret("STRIPE_WEBHOOK_SECRET") : null;
const WAKE_WEBHOOK_URL = config.wakeUp.enabled ? defineSecret("WAKE_WEBHOOK_URL") : null;
const WAKE_WEBHOOK_KEY = config.wakeUp.enabled && config.wakeUp.sendKey ? defineSecret("WAKE_WEBHOOK_KEY") : null;

const projector = createCrmProjector({
  users: config.users,
  activity: config.activity,
  health: config.health,
  operatorEmails: config.operatorEmails,
});

function stripeClient(): BillingStripeClient & RevenueStripeClient & Stripe {
  if (STRIPE_API_KEY === null) {
    throw new Error("Stripe is not enabled in the configuration.");
  }
  return new Stripe(STRIPE_API_KEY.value()) as unknown as BillingStripeClient & RevenueStripeClient & Stripe;
}

// ---------- the portal API ----------

const readStore = createProductionCrmReadStore({ timeZone: config.timeZone });
const mcpOAuthStore = createProductionMcpOAuthStore();

const crmDependencies: CrmApiDependencies = {
  ...readStore,
  ...createProductionCrmMutationStore(),
  ...createMcpConsentStore(mcpOAuthStore, config.mcp.extraRedirectUris),
  ...createProductionDailyStatsStore(),
  ...createProductionRevenueStore(),
  ...createProductionStatusStore((now) => readStore.projectionStatus(now), {
    timeZone: config.timeZone,
    usersCollection: config.users.collection,
    profileFields: config.users.fields,
    activityCollections: config.activity.map((source) => source.collection),
    stripeEnabled: config.stripe.enabled,
    stripeWebhook: stripeWebhookOn,
    wakeUp: { enabled: config.wakeUp.enabled, schedule: config.wakeUp.schedule },
  }),
  operatorEmails: config.operatorEmails,
  timeZone: config.timeZone,
};

export const crmPortalApi = onCall<unknown, Promise<unknown>>({ timeoutSeconds: 60 }, async (request) =>
  dispatchCrmApi({
    auth: request.auth,
    data: request.data,
    // The server's clock, read once per request and threaded through every
    // date comparison below it. Nothing under ./crm reads a clock of its own.
    now: new Date(),
    dependencies: crmDependencies,
  }),
);

// ---------- the MCP server ----------

/**
 * The live Auth record's claims, shaped like a decoded ID token, so every MCP
 * request runs the operator gate over current state rather than over whatever
 * was true when the connection was approved.
 */
async function lookupOperator(uid: string): Promise<Record<string, unknown> | null> {
  try {
    const user = await getAuth().getUser(uid);
    if (user.disabled) {
      return null;
    }
    return {
      email: user.email ?? null,
      email_verified: user.emailVerified,
      crmAdmin: user.customClaims?.crmAdmin,
      name: user.displayName ?? null,
    };
  } catch (error) {
    if ((error as { code?: unknown }).code === "auth/user-not-found") {
      return null;
    }
    throw error;
  }
}

/** Behind the web app's own origin: Hosting rewrites `/mcp`, `/oauth/**` and `/.well-known/**` here. */
export const crmMcp = onRequest(
  // Hosting rewrites need a publicly invokable function; every route
  // authenticates for itself.
  { invoker: "public", cors: false, timeoutSeconds: 30 },
  async (req, res) => {
    const response = await handleMcpHttp(
      { method: req.method, path: req.path, headers: req.headers, query: req.query, body: req.body },
      {
        origin: config.mcp.origin,
        extraRedirectUris: config.mcp.extraRedirectUris,
        store: mcpOAuthStore,
        lookupOperator,
        crm: crmDependencies,
        serverInfo: {
          name: config.mcp.serverName,
          title: config.mcp.serverTitle,
          version: "0.1.0",
          productDescription: config.mcp.productDescription,
          timeZone: config.timeZone,
        },
        log: (event, fields) => logger.info(event, fields),
      },
      new Date(),
    );
    res.status(response.status);
    for (const [name, value] of Object.entries(response.headers)) {
      res.set(name, value);
    }
    if (response.body === null) {
      res.end();
    } else {
      res.send(response.body);
    }
  },
);

// ---------- keeping the projection current ----------

const authUsers = functionsV1.region(config.region).auth.user();

export const crmOnUserCreated = authUsers.onCreate(async (user) => {
  await projector.refreshAccount(user.uid);
});

/** A deleted user's CRM data goes with them: the record, the Stripe copy, notes and follow-ups. */
export const crmOnUserDeleted = authUsers.onDelete(async (user) => {
  await eraseCrmAccount(user.uid);
  logger.info("crm.account.erased", {});
});

const profileFields = config.users.fields;
export const crmOnProfileWritten =
  config.users.collection === null
    ? undefined
    : onDocumentWritten(`${config.users.collection}/{uid}`, async (event) => {
        const before = event.data?.before.exists === true ? (event.data.before.data() ?? {}) : null;
        const after = event.data?.after.exists === true ? (event.data.after.data() ?? {}) : null;
        // A write to a field the projection does not read (a last-seen time,
        // a preference) is skipped, so a busy profile document costs nothing.
        if (profileChangeMatters(before, after, profileFields)) {
          await projector.refreshAccount(event.params.uid);
        }
      });

/** A function name from a collection id: letters, digits and underscores only, unique. */
function activityTriggerName(collection: string, taken: Set<string>): string {
  const base = collection.replace(/[^A-Za-z0-9_]/g, "_") || "source";
  let name = base;
  for (let suffix = 2; taken.has(name); suffix += 1) {
    name = `${base}_${suffix}`;
  }
  taken.add(name);
  return name;
}

/**
 * One `onDocumentCreated` per activity source, deployed as `crmActivity-<collection>`.
 * The activity time is the source's `timestampField`, the field the daily
 * rebuild counts by, or the event's own time when the document has none:
 * see `activityTimestamp` in ./crm/accounts.
 */
const activityTriggerNames = new Set<string>();
export const crmActivity = Object.fromEntries(
  config.activity.map((source) => [
    activityTriggerName(source.collection, activityTriggerNames),
    onDocumentCreated(source.triggerDocument ?? `${source.collection}/{docId}`, async (event) => {
      const accountId = activityUidOf(event.data?.get(source.userIdField));
      if (accountId === null) {
        return;
      }
      const occurredAt = activityTimestamp(event.data?.get(source.timestampField), event.time);
      await projector.recordActivity({ accountId, occurredAt, now: new Date() });
    }),
  ]),
);

// ---------- the daily refresh ----------

const REVENUE_BUDGET_MS = 60_000;

/**
 * Every morning, in order: refresh the Stripe copy, rebuild every record
 * (health and trial states roll over with the clock), compute monthly
 * recurring revenue, and record the day's counts for Growth. A Stripe failure
 * is logged and the rebuild still runs on the copy from the day before.
 */
export const crmDailyRefresh = onSchedule(
  {
    schedule: config.refreshSchedule,
    timeZone: config.timeZone,
    timeoutSeconds: 540,
    memory: "512MiB",
    secrets: STRIPE_API_KEY === null ? [] : [STRIPE_API_KEY],
  },
  async () => {
    const now = new Date();

    if (config.stripe.enabled) {
      try {
        const billing = await syncAllStripeBilling({ stripe: stripeClient(), match: config.stripe, now });
        logger.info("crm.stripe.synced", billing);
      } catch (error) {
        logger.error("crm.stripe.sync_failed", { code: (error as { code?: unknown }).code ?? null });
      }
    }

    const result = await runCrmBackfill(createProductionBackfillDependencies(projector));
    logger.info("crm.projections.refreshed", result);

    let revenue: { mrrAmount: number; currency: string } | null = null;
    if (config.stripe.enabled) {
      try {
        const outcome = await refreshCrmRevenue(createStripeRevenuePorts(stripeClient()), {
          budgetMs: REVENUE_BUDGET_MS,
          source: "daily",
          currency: config.currency,
        });
        revenue = outcome.revenue;
        logger.info("crm.revenue.recorded", { written: outcome.written });
      } catch (error) {
        logger.error("crm.revenue.failed", { code: (error as { code?: unknown }).code ?? null });
      }
    }

    const counts = await recordCrmDailyStats({
      date: dateKey(now, config.timeZone),
      now,
      activityTracked: config.activity.length > 0,
      revenue,
    });
    logger.info("crm.daily_stats.recorded", { accounts: counts.accounts, paying: counts.payingAccounts });
  },
);

// ---------- the morning wake-up ----------

/**
 * Posts today's attention list (ids and reasons only) to `WAKE_WEBHOOK_URL`.
 * Not retried by the scheduler: a second delivery could start a second agent
 * run. The call itself retries once, and only when the first attempt never
 * left the server. Each run writes its outcome to `crmWakeUps/{date}`.
 */
export const crmWakeUp =
  WAKE_WEBHOOK_URL === null
  ? undefined
  : onSchedule(
      {
        schedule: config.wakeUp.schedule,
        timeZone: config.timeZone,
        timeoutSeconds: 120,
        retryCount: 0,
        secrets: WAKE_WEBHOOK_KEY === null ? [WAKE_WEBHOOK_URL] : [WAKE_WEBHOOK_URL, WAKE_WEBHOOK_KEY],
      },
      async () => {
        const now = new Date();
        await runCrmWakeUp({
          now,
          date: dateKey(now, config.timeZone),
          dependencies: createProductionCrmWakeUpDependencies({
            webhookUrl: WAKE_WEBHOOK_URL.value(),
            webhookKey: WAKE_WEBHOOK_KEY === null ? "" : WAKE_WEBHOOK_KEY.value(),
            today: (at) => readStore.today(at),
            log: (level, event, fields) => logger[level](event, fields),
          }),
        });
      },
    );

// ---------- live Stripe updates ----------

const REVENUE_WEBHOOK_BUDGET_MS = 3_000;

/**
 * Deployed only with `stripe.webhook: true`. Point a Stripe webhook endpoint
 * at this function's URL with the events `customer.subscription.*` and
 * `invoice.payment_failed`. It re-reads that one customer and refreshes their
 * record within seconds, then refreshes the revenue figure on a best-effort
 * basis. Nothing here writes to Stripe. Without it the daily refresh reads
 * the same changes the next morning.
 */
export const crmStripeWebhook =
  STRIPE_API_KEY === null || STRIPE_WEBHOOK_SECRET === null
  ? undefined
  : onRequest(
      { invoker: "public", cors: false, timeoutSeconds: 60, secrets: [STRIPE_API_KEY, STRIPE_WEBHOOK_SECRET] },
      async (req, res) => {
        const signature = req.headers["stripe-signature"];
        if (req.method !== "POST" || typeof signature !== "string") {
          res.status(400).send("Expected a signed Stripe event.");
          return;
        }
        const stripe = stripeClient();
        let event: Stripe.Event;
        try {
          event = stripe.webhooks.constructEvent(req.rawBody, signature, STRIPE_WEBHOOK_SECRET.value());
        } catch {
          res.status(400).send("Signature check failed.");
          return;
        }

        const customerId = stripeEventCustomerId(event);
        if (customerId !== null) {
          const now = new Date();
          const uid = await syncStripeCustomer({ stripe, match: config.stripe, customerId, now });
          if (uid !== null) {
            await projector.refreshAccount(uid);
          }
          if (event.type.startsWith("customer.subscription.")) {
            const outcome = await runBestEffort(
              () =>
                refreshCrmRevenue(createStripeRevenuePorts(stripe), {
                  budgetMs: REVENUE_WEBHOOK_BUDGET_MS,
                  source: "webhook",
                  currency: config.currency,
                }),
              REVENUE_WEBHOOK_BUDGET_MS,
            );
            if (outcome.status !== "done") {
              logger.warn("crm.revenue.webhook_skipped", { outcome: outcome.status });
            }
          }
          logger.info("crm.stripe.event", { type: event.type, matched: uid !== null });
        }
        res.status(200).send({ received: true });
      },
    );

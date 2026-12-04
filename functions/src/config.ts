/**
 * SimplCRM configuration: the one file a fork edits.
 *
 * Everything that differs between one product and the next lives here: who
 * may sign in, which timezone "today" means, where users and their activity
 * live in Firestore, how Stripe customers map to users, and where the morning
 * wake-up is sent. The domain modules under `./crm` never import this file;
 * they receive the values they need as arguments, so tests pass their own.
 * Only `./index` reads it.
 *
 * Secrets never go here. They are Cloud Secret Manager values bound in
 * `./index`, each only when the feature that reads it is switched on:
 * `STRIPE_API_KEY` (`stripe.enabled`), `STRIPE_WEBHOOK_SECRET`
 * (`stripe.webhook`), `WAKE_WEBHOOK_URL` (`wakeUp.enabled`) and
 * `WAKE_WEBHOOK_KEY` (`wakeUp.sendKey`). A deploy asks only for the secrets
 * the configuration uses.
 *
 * `configProblems` lists what still needs changing. `./index` refuses to load
 * while it finds any, so a deploy with the example values fails before it
 * reaches Firebase instead of shipping a CRM nobody can sign in to.
 */

import { URL } from "node:url";

/** One Firestore collection whose new documents count as activity by a user. */
export type ActivitySource = {
  /**
   * The collection id, for example `"orders"`. With `collectionGroup: true`
   * this is the id of a subcollection that may sit under any parent, for
   * example `"messages"` under `"projects/{projectId}/messages"`.
   */
  collection: string;
  /** Query every collection with this id, wherever it is nested. Default false. */
  collectionGroup?: boolean;
  /** The field holding the Firebase Auth uid of the user who acted. */
  userIdField: string;
  /** A Firestore Timestamp field holding when the activity happened. */
  timestampField: string;
  /**
   * The document path the live trigger listens on. Defaults to
   * `"<collection>/{docId}"`, which is right for a top-level collection.
   * Required with `collectionGroup: true`, for example
   * `"projects/{projectId}/messages/{messageId}"`.
   */
  triggerDocument?: string;
};

export type SimplCrmConfig = {
  /**
   * Who may sign in to the web app and connect an agent over MCP. In code on
   * purpose: changing who can read every customer record should take a
   * commit and a deploy. Each operator also needs a verified email and the
   * `crmAdmin` custom claim (`scripts/set-admin-claim.mjs`).
   *
   * The web app signs in with this project's own Firebase Auth, so an
   * operator is also an Auth user. Accounts whose Auth email is on this list
   * are left out of the customer records, the counts, the daily stats and the
   * attention list.
   */
  operatorEmails: readonly string[];
  /**
   * The Cloud Functions region, for example `"us-central1"` or
   * `"europe-west1"`. Pick the one closest to your Firestore.
   */
  region: string;
  /**
   * The IANA timezone that "today", follow-up due dates, the daily stats and
   * the schedules use, for example `"Europe/Berlin"` or `"America/New_York"`.
   */
  timeZone: string;
  /**
   * The ISO 4217 code monthly recurring revenue is summed in, lower case.
   * Subscriptions in other currencies are counted apart, never converted.
   */
  currency: string;
  /**
   * Firebase Auth is always the roster: one CRM record per Auth user. A
   * profile collection, keyed by uid, is optional enrichment. Each field
   * names a field on that document; leave one out to ignore it.
   */
  users: {
    collection: string | null;
    fields: {
      /** Used only when the Auth user has no email. */
      email?: string;
      /** Preferred over the Auth display name when set. */
      displayName?: string;
      /** A Timestamp, used only when Auth has no creation time. */
      createdAt?: string;
      /** A short string saying where the user came from, for example an ad campaign. */
      source?: string;
    };
  };
  /**
   * What counts as product activity. Each new document is one activity for
   * the user it names. An empty list is valid: health is then "not tracked".
   * Each source needs two composite indexes, see `docs/configuration.md`.
   */
  activity: readonly ActivitySource[];
  /**
   * Stripe, read directly with a restricted read-only key. `match` says how
   * a Stripe customer is tied to a user: by a metadata key holding the uid,
   * or by email address. With `enabled: false` every account reads `signup`
   * and the status says billing is not tracked.
   */
  stripe: {
    enabled: boolean;
    match: "metadata" | "email";
    metadataKey: string;
    /**
     * Deploy `crmStripeWebhook`, which refreshes one customer within seconds
     * of a subscription change or a failed payment. Needs the secret
     * `STRIPE_WEBHOOK_SECRET` and an endpoint in the Stripe dashboard. Off,
     * Stripe is read by the daily refresh only. Default false.
     */
    webhook: boolean;
  };
  /**
   * Product health from the last activity: active through this many days,
   * quiet through `quietThroughDays`, dormant after.
   */
  health: {
    activeThroughDays: number;
    quietThroughDays: number;
  };
  /** When the daily rebuild runs, as a cron expression in `timeZone`. */
  refreshSchedule: string;
  /**
   * The morning wake-up: a POST to your agent's trigger URL with who needs
   * attention today (ids and reasons only). The URL is the secret
   * `WAKE_WEBHOOK_URL`; with `sendKey` the secret `WAKE_WEBHOOK_KEY` is sent
   * as `Authorization: Bearer <key>`.
   */
  wakeUp: {
    enabled: boolean;
    /** A cron expression in `timeZone`. Run it after `refreshSchedule`. */
    schedule: string;
    /** Bind and send `WAKE_WEBHOOK_KEY`. Turn off for a trigger URL that carries its own token. */
    sendKey: boolean;
  };
  mcp: {
    /**
     * The public origin the web app is served on, with no trailing slash,
     * for example `"https://crm.example.com"` or your Hosting site's
     * `"https://<site>.web.app"`. It is the OAuth issuer and the MCP resource.
     */
    origin: string;
    /** The MCP server's machine name and the title clients show. */
    serverName: string;
    serverTitle: string;
    /**
     * One or two sentences about your product, put at the top of the server
     * instructions so an agent knows whose customers these are.
     */
    productDescription: string;
    /**
     * OAuth redirect addresses allowed beyond the built-in ones, as exact
     * strings. Built in: Claude's callback
     * (`https://claude.ai/api/mcp/auth_callback`), Cursor's web callback
     * (`https://www.cursor.com/agents/mcp/oauth/callback`) and any loopback
     * address (`http://localhost:<port>/...`, `http://127.0.0.1:<port>/...`),
     * which covers Claude Code and the Cursor desktop app. Add another
     * client's callback here, an https address or an app's own scheme such
     * as `"cursor://anysphere.cursor-mcp/oauth/callback"`. The web app reads
     * the allowed address from the server, so nothing else needs editing.
     */
    extraRedirectUris: readonly string[];
  };
};

export const config: SimplCrmConfig = {
  operatorEmails: ["you@example.com"],
  region: "us-central1",
  timeZone: "UTC",
  currency: "usd",
  users: {
    collection: "users",
    fields: {
      email: "email",
      displayName: "displayName",
      createdAt: "createdAt",
      source: "source",
    },
  },
  activity: [],
  stripe: {
    enabled: false,
    match: "metadata",
    metadataKey: "firebaseUid",
    webhook: false,
  },
  health: {
    activeThroughDays: 7,
    quietThroughDays: 13,
  },
  refreshSchedule: "0 5 * * *",
  wakeUp: {
    enabled: false,
    schedule: "0 9 * * *",
    sendKey: true,
  },
  mcp: {
    origin: "https://crm.example.com",
    serverName: "simplcrm",
    serverTitle: "SimplCRM",
    productDescription: "",
    extraRedirectUris: [],
  },
};

/** A Cloud Functions region id: `us-central1`, `europe-west2`, `northamerica-northeast1`. */
const REGION = /^[a-z]+-[a-z]+[0-9]{1,2}$/;
/**
 * Schemes a redirect address may never use: they run code in, or read from,
 * the page or machine that follows them.
 */
const FORBIDDEN_REDIRECT_SCHEMES: ReadonlySet<string> = new Set([
  "javascript:",
  "data:",
  "vbscript:",
  "file:",
  "blob:",
  "about:",
  "ftp:",
  "ws:",
  "wss:",
]);
const FIELD_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const COLLECTION_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** The shipped example values, which a deploy must replace. */
const EXAMPLE_OPERATOR = "you@example.com";
const EXAMPLE_ORIGIN = "https://crm.example.com";

/**
 * Why an extra redirect address cannot be allowed, or null when it can. The
 * server compares registered addresses to these strings exactly, so each
 * must already be in the canonical form a URL parser prints.
 */
function redirectUriProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "is not a URL";
  }
  if (url.href !== raw) {
    return `is not in canonical form; write it as "${url.href}"`;
  }
  if (raw.includes("#") || url.username !== "" || url.password !== "") {
    return "must not carry a fragment or a user name";
  }
  if (FORBIDDEN_REDIRECT_SCHEMES.has(url.protocol)) {
    return `uses the ${url.protocol} scheme, which can never be a redirect`;
  }
  if (url.protocol === "http:") {
    return "uses plain http; loopback addresses are already allowed and anything else must be https";
  }
  return null;
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Hosts `allowLoopbackOrigin` accepts over plain http. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost"]);

export type ConfigCheckOptions = {
  /**
   * Accept a plain-http loopback `mcp.origin` such as `http://127.0.0.1:5055`.
   * Only the emulator test configuration (`./emulator-config`) is checked
   * with this on: a deployed origin is always https.
   */
  allowLoopbackOrigin?: boolean;
};

/**
 * Every reason this configuration cannot be deployed, as sentences for the
 * person editing it. Empty means ready. Pure, so it is tested directly.
 */
export function configProblems(candidate: SimplCrmConfig, options: ConfigCheckOptions = {}): string[] {
  const problems: string[] = [];

  if (candidate.operatorEmails.length === 0) {
    problems.push("operatorEmails is empty, so nobody could sign in.");
  }
  for (const email of candidate.operatorEmails) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      problems.push(`operatorEmails holds "${email}", which is not an email address.`);
    } else if (email.trim().toLowerCase() === EXAMPLE_OPERATOR) {
      problems.push(`operatorEmails still holds the example address "${email}". Put your own address there.`);
    }
  }

  if (!REGION.test(candidate.region)) {
    problems.push(`region "${candidate.region}" is not a Cloud Functions region such as "us-central1" or "europe-west1".`);
  }
  if (!isValidTimeZone(candidate.timeZone)) {
    problems.push(`timeZone "${candidate.timeZone}" is not an IANA timezone such as "Europe/Paris".`);
  }
  if (!/^[a-z]{3}$/.test(candidate.currency)) {
    problems.push(`currency "${candidate.currency}" must be a three-letter lower-case code such as "usd".`);
  }

  const { collection, fields } = candidate.users;
  if (collection !== null && !COLLECTION_ID.test(collection)) {
    problems.push(`users.collection "${collection}" is not a collection id.`);
  }
  for (const [name, path] of Object.entries(fields)) {
    if (path !== undefined && !FIELD_PATH.test(path)) {
      problems.push(`users.fields.${name} "${path}" is not a field path.`);
    }
  }

  candidate.activity.forEach((source, index) => {
    const where = `activity[${index}]`;
    if (!COLLECTION_ID.test(source.collection)) {
      problems.push(`${where}.collection "${source.collection}" is not a collection id.`);
    }
    if (!FIELD_PATH.test(source.userIdField)) {
      problems.push(`${where}.userIdField "${source.userIdField}" is not a field path.`);
    }
    if (!FIELD_PATH.test(source.timestampField)) {
      problems.push(`${where}.timestampField "${source.timestampField}" is not a field path.`);
    }
    if (source.collectionGroup === true && source.triggerDocument === undefined) {
      problems.push(`${where} is a collection group, so it needs a triggerDocument path.`);
    }
    if (source.triggerDocument !== undefined) {
      const segments = source.triggerDocument.split("/");
      if (segments.length % 2 !== 0 || segments[segments.length - 2] !== source.collection) {
        problems.push(
          `${where}.triggerDocument "${source.triggerDocument}" must be a document path ending in "${source.collection}/{id}".`,
        );
      }
    }
  });

  if (candidate.stripe.webhook && !candidate.stripe.enabled) {
    problems.push("stripe.webhook is on but stripe.enabled is off; turn Stripe on or the webhook off.");
  }
  if (candidate.stripe.match === "metadata" && !FIELD_PATH.test(candidate.stripe.metadataKey)) {
    problems.push(`stripe.metadataKey "${candidate.stripe.metadataKey}" is not a metadata key.`);
  }

  const { activeThroughDays, quietThroughDays } = candidate.health;
  if (!Number.isInteger(activeThroughDays) || activeThroughDays < 0) {
    problems.push("health.activeThroughDays must be a whole number of days, zero or more.");
  }
  if (!Number.isInteger(quietThroughDays) || quietThroughDays < activeThroughDays) {
    problems.push("health.quietThroughDays must be a whole number, at least activeThroughDays.");
  }

  let origin: URL | null = null;
  try {
    origin = new URL(candidate.mcp.origin);
  } catch {
    problems.push(`mcp.origin "${candidate.mcp.origin}" is not a URL.`);
  }
  if (origin !== null) {
    const loopback =
      options.allowLoopbackOrigin === true && origin.protocol === "http:" && LOOPBACK_HOSTS.has(origin.hostname);
    if ((origin.protocol !== "https:" && !loopback) || origin.origin !== candidate.mcp.origin) {
      problems.push(`mcp.origin must be a bare https origin with no path or trailing slash, such as "https://crm.example.com".`);
    } else if (candidate.mcp.origin === EXAMPLE_ORIGIN) {
      problems.push(`mcp.origin is still the example "${candidate.mcp.origin}". Put the address your web app is served on.`);
    }
  }
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(candidate.mcp.serverName)) {
    problems.push("mcp.serverName must be lower-case letters, digits and hyphens.");
  }
  for (const uri of candidate.mcp.extraRedirectUris) {
    const problem = redirectUriProblem(uri);
    if (problem !== null) {
      problems.push(`mcp.extraRedirectUris holds "${uri}", which ${problem}.`);
    }
  }

  return problems;
}

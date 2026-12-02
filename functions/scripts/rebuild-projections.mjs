/**
 * Rebuild every SimplCRM customer record from source.
 *
 *   cd functions && npm run build
 *   node scripts/rebuild-projections.mjs --project=<your-project-id>
 *
 * The triggers keep `crmAccounts` current and `crmDailyRefresh` rebuilds it
 * every morning; this is the same rebuild on demand, for after a config
 * change (a new activity source, a different profile collection) or the
 * first deploy, when the records do not exist yet.
 *
 * With `stripe.enabled` in `src/config.ts` and a `STRIPE_API_KEY` in the
 * environment (a restricted read-only key), it first refreshes the Stripe copy
 * the records are built from. Without a key the copy is left as it is.
 *
 * It uses Application Default Credentials. The argument is validated before
 * `firebase-admin` is loaded. Output is counts only: a script that echoed the
 * ids it touched would put the customer list into a terminal history.
 */

import { createRequire } from "node:module";

const USAGE = "Usage:\n  node scripts/rebuild-projections.mjs --project=<project-id>";
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function failureCode(error) {
  if (typeof error === "object" && error !== null) {
    if (typeof error.code === "string" && error.code !== "") {
      return error.code;
    }
    if (typeof error.constructor?.name === "string") {
      return error.constructor.name;
    }
  }
  return "unknown error";
}

async function main() {
  const argv = process.argv.slice(2);
  const match = argv.length === 1 ? /^--project=(.+)$/.exec(argv[0]) : null;
  if (match === null) {
    fail(`Refusing to run.\n\n${USAGE}`);
  }
  if (!PROJECT_ID.test(match[1])) {
    fail("--project is not a Firebase project id.");
  }

  const require = createRequire(import.meta.url);
  let config;
  let createCrmProjector;
  let runCrmBackfill;
  let createProductionBackfillDependencies;
  let syncAllStripeBilling;
  try {
    ({ config } = require("../lib/config.js"));
    ({ createCrmProjector } = require("../lib/crm/accounts.js"));
    ({ runCrmBackfill, createProductionBackfillDependencies } = require("../lib/crm/backfill.js"));
    ({ syncAllStripeBilling } = require("../lib/crm/billing.js"));
  } catch {
    fail("Could not load the compiled code. Run `npm run build` in functions/ first.");
  }

  const { initializeApp, applicationDefault } = await import("firebase-admin/app");
  initializeApp({ credential: applicationDefault(), projectId: match[1] });

  const stripeKey = process.env.STRIPE_API_KEY ?? "";
  if (config.stripe.enabled && stripeKey !== "") {
    const { default: Stripe } = await import("stripe");
    const billing = await syncAllStripeBilling({
      stripe: new Stripe(stripeKey),
      match: config.stripe,
      now: new Date(),
    });
    process.stdout.write(
      `Stripe: ${billing.customers} customers, ${billing.matchedUsers} matched to users, ${billing.unmatchedCustomers} unmatched, ${billing.customersWithoutUser} naming a user who no longer exists.\n`,
    );
  } else if (config.stripe.enabled) {
    process.stdout.write("Stripe: no STRIPE_API_KEY in the environment, so the stored copy is used as it is.\n");
  }

  const projector = createCrmProjector({
    users: config.users,
    activity: config.activity,
    health: config.health,
    operatorEmails: config.operatorEmails,
  });
  const result = await runCrmBackfill(createProductionBackfillDependencies(projector));
  process.stdout.write(
    `Rebuilt: ${result.discovered} found, ${result.refreshed} refreshed, ${result.deletedStale} removed (users who have gone, and operators).\n`,
  );
}

main().catch((error) => {
  fail(`Failed: ${failureCode(error)}`);
});

/**
 * Grant the SimplCRM operator claim (`crmAdmin: true`) to one user.
 *
 *   cd functions && npm run build
 *   node scripts/set-admin-claim.mjs --project=<your-project-id> --email=<you@yourdomain>
 *
 * Both arguments are required. The address must already be on
 * `operatorEmails` in `src/config.ts` (read from the compiled `lib/config.js`),
 * so this script can never make someone an operator that the code does not
 * already name: giving a person every customer record takes a commit, not
 * just a command.
 *
 * It uses Application Default Credentials (`gcloud auth application-default
 * login`, or `GOOGLE_APPLICATION_CREDENTIALS`). Arguments are validated
 * before `firebase-admin` is loaded, so a rejected command never resolves a
 * credential or reaches the network.
 *
 * Custom claims are replaced wholesale by `setCustomUserClaims`, so the merge
 * is done first by the compiled `mergeCrmAdminClaims`, the function the unit
 * tests cover. Refresh tokens are revoked afterwards because a custom claim
 * only appears in a newly minted ID token: sign in again to pick it up.
 *
 * Failures print an error code rather than a message, because Admin SDK
 * messages can quote the path of a credential file.
 */

import { createRequire } from "node:module";

const USAGE = [
  "Usage:",
  "  node scripts/set-admin-claim.mjs --project=<project-id> --email=<address on operatorEmails>",
].join("\n");

const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

/** Exactly `--project=` and `--email=`, each once, nothing else. */
function parseArguments(argv) {
  const values = {};
  for (const argument of argv) {
    const match = /^--(project|email)=(.+)$/.exec(argument);
    if (match === null || match[1] in values) {
      return null;
    }
    values[match[1]] = match[2];
  }
  return values.project !== undefined && values.email !== undefined ? values : null;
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
  const args = parseArguments(process.argv.slice(2));
  if (args === null) {
    fail(`Refusing to run.\n\n${USAGE}`);
  }
  if (!PROJECT_ID.test(args.project)) {
    fail("--project is not a Firebase project id.");
  }

  const require = createRequire(import.meta.url);
  let config;
  let mergeCrmAdminClaims;
  try {
    ({ config } = require("../lib/config.js"));
    ({ mergeCrmAdminClaims } = require("../lib/crm/auth.js"));
  } catch {
    fail("Could not load the compiled code. Run `npm run build` in functions/ first.");
  }

  const email = args.email.trim().toLowerCase();
  const operators = config.operatorEmails.map((address) => address.trim().toLowerCase());
  if (!operators.includes(email)) {
    fail("That address is not on operatorEmails in src/config.ts. Add it there, rebuild, and run this again.");
  }

  const { initializeApp, applicationDefault } = await import("firebase-admin/app");
  const { getAuth } = await import("firebase-admin/auth");
  initializeApp({ credential: applicationDefault(), projectId: args.project });

  const auth = getAuth();
  const user = await auth.getUserByEmail(email);
  if (!user.emailVerified) {
    process.stdout.write("Note: this address is not verified yet. Sign-in is refused until it is.\n");
  }
  await auth.setCustomUserClaims(user.uid, mergeCrmAdminClaims(user.customClaims));
  await auth.revokeRefreshTokens(user.uid);

  process.stdout.write("Operator claim set. Refresh tokens revoked: sign in again to pick it up.\n");
}

main().catch((error) => {
  fail(`Failed: ${failureCode(error)}`);
});

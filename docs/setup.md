# Setup: from clone to a connected agent

This guide deploys SimplCRM into a Firebase project you already have and ends with
your agent connected over MCP. Follow the steps in order. Each one says what a good
result looks like.

SimplCRM deploys as its own Functions codebase (`simplcrm`) and its own Hosting site
(target `crm`). It never deploys Firestore rules or indexes, and the deploy command in
step 9 touches nothing else in your project.

## Prerequisites

- **A Firebase project on the Blaze plan.** Scheduled functions, secrets and 2nd gen
  functions need it. Firestore must already be created in the project.
- **Node.js 22.23.4 or later** (the version in `.nvmrc`; `nvm use` picks it up).
  `node --version` should print `v22.23.4` or higher. Some dependencies refuse older
  versions.
- **The Firebase CLI** (`firebase-tools`), signed in to an account that can deploy to
  the project: `npm install -g firebase-tools`, then `firebase login`. It creates the
  Hosting site, sets the secrets, deploys, and runs the optional emulator suites
  (`npm run test:emulator` and `npm run test:e2e`, which also need Java 21 or later).
- **The Google Cloud CLI** (`gcloud`), for Application Default Credentials only (next
  item). It is not used to deploy.
- **Google sign-in enabled in Firebase Authentication.** The web app signs operators
  in with Google only (Firebase console, Authentication, Sign-in method, Google).
  It signs in with **your project's own Firebase Auth**, the same one your customers
  use, so your operator account is a user in that project like any customer. SimplCRM
  leaves every address on `operatorEmails` out of the customer records, the counts, the
  daily stats and the attention list, so you never show up as your own customer. If you
  would rather keep operators out of your product's Auth entirely, there is no separate
  sign-in in v0.1: use a Google account that never signs in to your product itself.
- **Application Default Credentials** for the two admin scripts
  (`set-admin-claim.mjs` and `rebuild-projections.mjs`), which run on your machine and
  talk to your project with the Admin SDK: `gcloud auth application-default login`, or
  `GOOGLE_APPLICATION_CREDENTIALS` pointing at a key you are allowed to use.
- **Optional: a Stripe account.** Without it every customer reads as `signup` and
  revenue is not tracked. See [configuration.md](configuration.md#what-not-tracked-means).

## 1. Clone and install

```bash
git clone https://github.com/Gauthi3r/simplCRM.git
cd simplCRM
cd functions && npm install && cd ..
cd web && npm install && cd ..
```

Both installs are needed: the deploy builds and lints `functions/` and builds `web/`
as predeploy steps (`firebase.json`).

## 2. Edit `functions/src/config.ts`

This is the one file you edit. Every field is described in
[configuration.md](configuration.md). At minimum:

- `operatorEmails`: your own Google account address, replacing `you@example.com`.
- `mcp.origin`: the address the web app will be served on, with no trailing slash. For
  a Hosting site called `acme-crm` that is `"https://acme-crm.web.app"`.
- `region`, `timeZone` and `currency`.
- `users`, `activity`, `stripe` and `wakeUp` to match your project.

`functions/src/index.ts` runs `configProblems(config)` when it loads and throws if it
finds anything, so a deploy with the example values fails before anything reaches
Firebase. The error lists every problem, for example:

```
SimplCRM: edit functions/src/config.ts first.
- operatorEmails still holds the example address "you@example.com". Put your own address there.
- mcp.origin is still the example "https://crm.example.com". Put the address your web app is served on.
```

Check your edit compiles:

```bash
cd functions && npm run typecheck && cd ..
```

The full test suite comes after step 4: one of its tests checks that the region in
`firebase.json` matches `region` here, so it fails until both say the same.

## 3. Point the CLI at your project and create the Hosting site

Copy the example and put in your project id and a new Hosting site id:

```bash
cp .firebaserc.example .firebaserc
```

```json
{
  "projects": { "default": "acme-prod" },
  "targets": {
    "acme-prod": { "hosting": { "crm": ["acme-crm"] } }
  }
}
```

Create the site, if it does not exist yet, and attach it to the `crm` target (this
writes the same `targets` entry if you did not edit it by hand):

```bash
firebase hosting:sites:create acme-crm
firebase target:apply hosting crm acme-crm
```

Use a site of its own. The deploy replaces whatever the `crm` target's site serves.

`.firebaserc` is gitignored, so your project id stays out of the repository.

## 4. Make the region match in `firebase.json`

The three Hosting rewrites send `/mcp`, `/oauth/**` and `/.well-known/**` to the
`crmMcp` function, and each names a region. Change all three to the value of
`region` in `config.ts`:

```json
{ "source": "/mcp", "function": { "functionId": "crmMcp", "region": "europe-west1" } },
{ "source": "/oauth/**", "function": { "functionId": "crmMcp", "region": "europe-west1" } },
{ "source": "/.well-known/**", "function": { "functionId": "crmMcp", "region": "europe-west1" } },
```

With the default `us-central1` there is nothing to change. The region appears in three
places in total: `config.ts`, these rewrites, and `VITE_FUNCTIONS_REGION` in step 8.

Pick a region close to your Firestore database. Firestore triggers
(`crmOnProfileWritten`, `crmActivity-*`) must run in a region your database location
supports.

Now run the tests, which check your configuration and these rewrites together:

```bash
cd functions && npm test && cd ..
```

A good result ends with `fail 0`. A failing test named "sends /mcp, /oauth/** and
/.well-known/** to crmMcp in the configured region" means a rewrite still names another
region.

## 5. Protect the CRM collections

Open [`firestore.rules.example`](../firestore.rules.example) and copy the block between
`SimplCRM: begin` and `SimplCRM: end` into your own `firestore.rules`, inside
`match /databases/{database}/documents`, above any broader match. Then deploy your rules
the way you normally do.

The block denies every client read and write on all eleven `crm*` collections:
`crmAccounts`, `crmBilling`, `crmNotes`, `crmFollowUps`, `crmStats`, `crmDailyStats`,
`crmWakeUps`, `crmMcpClients`, `crmMcpAuthRequests`, `crmMcpGrants`, `crmMcpTokens`.
SimplCRM's functions use the Admin SDK, which is not subject to rules, and the web app
reaches the data only through the `crmPortalApi` callable.

Each collection is listed by name on purpose. Rules are additive, so a broad `allow`
elsewhere in your file would open a collection a catch-all deny did not name.

## 6. Add the indexes

Merge these into your own `firestore.indexes.json` and deploy your indexes the way you
normally do. SimplCRM never deploys indexes itself.

**Two composite indexes per activity source.** For each entry in `config.activity`,
the projection runs a range count and two ordered reads filtered by the user id, which
need `(userIdField, timestampField)` in both directions. For a source
`{ collection: "orders", userIdField: "userId", timestampField: "createdAt" }`:

```json
{
  "indexes": [
    {
      "collectionGroup": "orders",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "userId", "order": "ASCENDING" },
        { "fieldPath": "createdAt", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "orders",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "userId", "order": "ASCENDING" },
        { "fieldPath": "createdAt", "order": "DESCENDING" }
      ]
    }
  ]
}
```

For a source with `collectionGroup: true`, use `"queryScope": "COLLECTION_GROUP"` in
both. Firestore does not maintain single-field indexes at collection-group scope by
default, so also add a field override that enables one on the user id field, which
the plain per-user count needs:

```json
{
  "fieldOverrides": [
    {
      "collectionGroup": "messages",
      "fieldPath": "authorId",
      "indexes": [
        { "order": "ASCENDING", "queryScope": "COLLECTION" },
        { "order": "ASCENDING", "queryScope": "COLLECTION_GROUP" }
      ]
    }
  ]
}
```

With no activity source there are no composite indexes to add. Every other SimplCRM
query uses Firestore's automatic single-field indexes.

**Required: TTL clean-up.** [`firestore.indexes.json`](../firestore.indexes.json) holds
four field overrides that turn on a TTL policy for `expiresAt` on `crmMcpAuthRequests`,
`crmMcpTokens`, `crmMcpGrants` and `crmMcpClients`. Merge them into yours and deploy
them the way you deploy your indexes, or create the same four policies in the console
(Firestore, Time-to-live, one per collection, field `expiresAt`).

This is not optional. Client registration and connection requests are open to anyone
by design (that is how MCP clients connect), so these collections take writes from
callers nobody has approved yet. The caps in [mcp.md](mcp.md#expiry) bound how fast they
grow; the TTL policies are what removes the documents once they expire. Without them
every expired request, token and unapproved client stays in your database for good.
The code never relies on the deletion for correctness: every check compares the dates
itself. A good result is four policies listed as **Serving** in the console.

## 7. Set the secrets

Secrets live in Cloud Secret Manager and are bound in `functions/src/index.ts`. Set only
the ones your configuration uses. Each command prompts for the value.

| Secret | Needed when | What it is |
| --- | --- | --- |
| `STRIPE_API_KEY` | `stripe.enabled: true` | A restricted, read-only Stripe key (below) |
| `STRIPE_WEBHOOK_SECRET` | `stripe.enabled: true` and `stripe.webhook: true` | The signing secret of the webhook endpoint in step 14 |
| `WAKE_WEBHOOK_URL` | `wakeUp.enabled: true` | Your agent's trigger URL, `https://` only |
| `WAKE_WEBHOOK_KEY` | `wakeUp.enabled: true` and `wakeUp.sendKey: true` | Sent as `Authorization: Bearer <key>` |

```bash
firebase functions:secrets:set STRIPE_API_KEY
firebase functions:secrets:set STRIPE_WEBHOOK_SECRET
firebase functions:secrets:set WAKE_WEBHOOK_URL
firebase functions:secrets:set WAKE_WEBHOOK_KEY
```

A secret is declared only when the configuration uses it, so a deploy never asks for one
you have not turned on. In particular `crmStripeWebhook` and `STRIPE_WEBHOOK_SECRET`
exist only with `stripe.webhook: true`: with Stripe enabled and the webhook off (the
default), only `STRIPE_API_KEY` is needed. Turn the webhook on in step 14.

**The Stripe key.** In the Stripe Dashboard, Developers, API keys, create a restricted
key with **Read** on exactly these resources and nothing else:

| Resource | Why |
| --- | --- |
| Customers | list every customer, and retrieve one from the webhook |
| Subscriptions | list subscriptions in every status |
| Products | the plan name shown on a customer |
| Coupons | discounts, for monthly recurring revenue |

SimplCRM never writes to Stripe, so it needs no Write permission. If a revenue or sync
run logs a permission error, the Stripe message names the resource that is missing.

## 8. Configure and build the web app

```bash
cp web/.env.example web/.env.production.local
```

Fill in the four values from the Firebase console, Project settings, Your apps, your
web app (create one if the project has none):

```
VITE_FIREBASE_API_KEY=AIza...
VITE_FIREBASE_AUTH_DOMAIN=acme-prod.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=acme-prod
VITE_FIREBASE_APP_ID=1:123456789012:web:abc123def456
VITE_FUNCTIONS_REGION=us-central1
```

These are public web configuration, not secrets; never put a secret in a `VITE_*`
variable, because it ships in the bundle. `VITE_FUNCTIONS_REGION` must equal `region`
in `config.ts`. `.env.production.local` is gitignored.

Build once to check the values:

```bash
cd web && npm run build && cd ..
```

A good result ends with Vite's list of files in `web/dist/`. A missing, blank or
placeholder value stops the build with a sentence naming it.

Then make sure the Hosting site's domain (`acme-crm.web.app`) is listed in Firebase
Authentication, Settings, Authorized domains. Add it if it is not, or Google sign-in
fails on that site.

## 9. Deploy

```bash
firebase deploy --only functions:simplcrm,hosting:crm
```

This deploys only SimplCRM's functions codebase and its Hosting site. The first deploy
may ask to enable Google Cloud APIs (Cloud Functions, Cloud Run, Eventarc, Cloud
Scheduler, Secret Manager); accept. Functions deployed:

| Function | Kind | Deployed when |
| --- | --- | --- |
| `crmPortalApi` | callable | always |
| `crmMcp` | HTTP | always |
| `crmOnUserCreated`, `crmOnUserDeleted` | Auth triggers | always |
| `crmDailyRefresh` | scheduled, `refreshSchedule` | always |
| `crmOnProfileWritten` | Firestore trigger | `users.collection` is not null |
| `crmActivity-<collection>` | Firestore trigger, one per source | `activity` is not empty |
| `crmWakeUp` | scheduled, `wakeUp.schedule` | `wakeUp.enabled` |
| `crmStripeWebhook` | HTTP | `stripe.enabled` and `stripe.webhook` |

A good result ends with `Deploy complete!` and a Hosting URL. Opening the URL shows the
sign-in screen.

## 10. Make yourself an operator

The gate needs three things: your verified email on `operatorEmails`, and the
`crmAdmin` custom claim set to `true`.

1. Open the web app and press **Continue with Google** with the address you put in
   `operatorEmails`. Expect "This account does not have access to the CRM.": the claim is
   not set yet. Signing in once creates your Firebase Auth user.
2. Grant the claim:

   ```bash
   cd functions
   npm run build
   node scripts/set-admin-claim.mjs --project=acme-prod --email=you@acme.example
   cd ..
   ```

   A good result prints `Operator claim set. Refresh tokens revoked: sign in again to
   pick it up.` The script refuses any address that is not on `operatorEmails` in the
   compiled config, and it keeps any other custom claims the account already has.
3. Sign out of the web app and sign in again. You land on Home.

## 11. Build the records for the first time

New users get a record as they sign up (`crmOnUserCreated`), but users who existed
before the deploy have none until `crmDailyRefresh` runs at `refreshSchedule`. Build
them now:

```bash
cd functions
npm run build
STRIPE_API_KEY=rk_live_... node scripts/rebuild-projections.mjs --project=acme-prod
cd ..
```

Leave out `STRIPE_API_KEY` when Stripe is off, or to reuse the Stripe copy already
stored. A good result prints counts only:

```
Stripe: 214 customers, 198 matched to users, 16 unmatched, 0 naming a user who no longer exists.
Rebuilt: 1203 found, 1202 refreshed, 1 removed (users who have gone, and operators).
```

The one removed here is you: operators get no customer record.

The script rebuilds records only. Monthly recurring revenue and the first Growth data
point appear after the first `crmDailyRefresh`. To get them straight away, open Google
Cloud console, Cloud Scheduler, and press **Force run** on the `crmDailyRefresh` job.

Run the script again whenever you change `users` or `activity`.

## 12. Connect your agent

Your MCP server address is `mcp.origin` followed by `/mcp`, for example
`https://acme-crm.web.app/mcp`. The web app shows it too, under **Connected agents** in
the avatar menu. Settings lists the agents you have connected, each with **Revoke**.

1. In your agent, add a remote MCP server (in Claude: a custom connector) with that
   address. No client id or secret is needed; the client registers itself.
2. The agent opens your web app's **Connect** screen. Sign in if asked.
3. Check the screen: the name is what the app calls itself, and **Returns to** is the
   address the server checked. Press **Approve** only for a connection you started a
   moment ago. A request expires after ten minutes and can be answered once.
4. The browser returns to the agent, which now lists eight tools.

Ask the agent to call `crm_status` first. It names you as the operator, says how fresh
the records are and which sources are connected.

Claude (web, phone and desktop), Claude Code, Cursor (desktop, web and cloud agents) and
any client on a loopback address work without configuration. Other clients need their
callback added to `mcp.extraRedirectUris`; the registration error names the address to
add. See [mcp.md](mcp.md#redirect-addresses).

## 13. Set up the morning wake-up (optional)

With `wakeUp.enabled: true` and `WAKE_WEBHOOK_URL` set, `crmWakeUp` posts today's
attention list (ids and reasons only) to your agent's trigger URL at `wakeUp.schedule`.
Payload, retry rules and an example agent prompt are in [wake-up.md](wake-up.md).

## 14. Connect the Stripe webhook (optional)

Without the webhook, Stripe changes reach the CRM at the next daily refresh. With it, a
failed payment or a new subscription updates that customer within seconds.

1. Set `stripe.webhook: true` in `functions/src/config.ts`, store any placeholder as
   `STRIPE_WEBHOOK_SECRET` (`firebase functions:secrets:set STRIPE_WEBHOOK_SECRET`) and
   deploy, so the function exists and has a URL. Until step 4 it rejects every event as
   unsigned.
2. Find the URL of `crmStripeWebhook`: the deploy prints it, and it is listed in the
   Firebase console, Functions.
3. In the Stripe Dashboard, Developers, Webhooks, add an endpoint with that URL and these
   events:
   - every `customer.subscription.*` event (`created`, `updated`, `deleted`, `paused`,
     `resumed`, `trial_will_end`, and the `pending_update_*` events)
   - `invoice.payment_failed`
4. Copy the endpoint's signing secret (`whsec_...`) and store it:

   ```bash
   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET
   firebase deploy --only functions:simplcrm
   ```

   A function picks up a new secret version only when it is deployed again.
5. Send a test event from Stripe. A good result is a `200` with `{"received":true}`. An
   unsigned or wrongly signed request gets a `400`.

## Troubleshooting

**The deploy fails with `SimplCRM: edit functions/src/config.ts first.`** The load-time
guard found example or invalid values. Fix every line it lists, then deploy again.

**The deploy fails because a secret does not exist.** A function binds a secret your
configuration turned on: Stripe needs `STRIPE_API_KEY`, and `STRIPE_WEBHOOK_SECRET` too
with `stripe.webhook: true`; the wake-up needs `WAKE_WEBHOOK_URL`, and `WAKE_WEBHOOK_KEY` unless `wakeUp.sendKey` is
`false`. Set it (step 7) and deploy again.

**The first deploy of a Firestore trigger fails with a permissions error.** Google Cloud
sometimes needs a few minutes to set up Eventarc's permissions on a project's first 2nd
gen trigger. Wait and deploy again.

**`npm run build` in `web/` fails with a `VITE_FIREBASE_*` message.** A value is missing,
blank, a placeholder, or the wrong shape (the auth domain is a bare host, the app id
looks like `1:<number>:web:<id>`). Fix `web/.env.production.local`.

**Every call from the web app fails, or `/mcp` returns 404.** The region does not match
in all three places: `region` in `config.ts`, the three rewrites in `firebase.json`, and
`VITE_FUNCTIONS_REGION`. Make them equal, rebuild the web app and deploy.

**The web app says "This account does not have access to the CRM."** The message is the
same for every failed check on purpose. Check, in order: the address is on `operatorEmails`
(compare lower case) and the functions were deployed after you added it; you ran
`set-admin-claim.mjs` for that address against the right `--project`; you signed out and
in again afterwards.

**The Google sign-in popup closes with an error.** The Hosting site's domain is not in
Authentication, Authorized domains, or Google is not enabled as a sign-in method.

**`set-admin-claim.mjs` says `Refusing to run.`** It takes exactly `--project=<id>` and
`--email=<address>`, each once. **`That address is not on operatorEmails`**: add it to
`config.ts`, then `npm run build` in `functions/`. **`Failed: auth/user-not-found`**:
sign in to the web app once first. Another `Failed: <code>` usually means Application
Default Credentials are missing or belong to an account without access to the project.

**The web app says the CRM has more than 2000 customer records or pending follow-ups.**
The web app reads the whole customer base at once and refuses to show a partial list.
v0.1 supports up to 2000 accounts and 2000 pending follow-ups in total; completing the
follow-ups that are done brings the second back under. See
[Limits](architecture.md#limits).

**A screen fails after a hand edit in the console.** Records are read strictly and a
malformed one takes the screen down rather than inventing a value. Run
`scripts/rebuild-projections.mjs` to rewrite every `crmAccounts` record.

**Customers have no activity, or the rebuild fails with `FAILED_PRECONDITION`.** An
activity source is missing its composite indexes (step 6). The error message from
Firestore includes a link that creates the missing one.

**The agent cannot connect: `invalid_redirect_uri`.** The client's callback is not on the
allow-list. The error names the refused address; add that exact string to
`mcp.extraRedirectUris` and deploy. See [mcp.md](mcp.md#redirect-addresses).

**The agent connected but every call returns 401 `invalid_token`.** The access token
expired and the client did not refresh, the grant was revoked, or your account lost the
`crmAdmin` claim or was disabled. Each MCP request re-checks the operator gate against the
live Auth record. Connect again.

**`crm_status` reports stale records.** `crmDailyRefresh` did not run or failed. Look for
`crm.projections.refreshed` in the function's logs; a Stripe failure is logged as
`crm.stripe.sync_failed` and does not stop the rebuild.

**The wake-up did not arrive.** See [wake-up.md](wake-up.md#troubleshooting).

# Architecture

SimplCRM is a read model built inside your Firebase project. It reads Firebase Auth,
optional Firestore collections you name, and optionally Stripe; it writes only to its own
`crm*` collections; and it exposes the result through one callable for the web app and
one MCP server for your agent.

## Data flow

```mermaid
flowchart LR
  subgraph sources["Sources (read only)"]
    auth["Firebase Auth<br/>the roster"]
    profiles[("Profile collection<br/>config.users")]
    activity[("Activity collections<br/>config.activity")]
    stripe["Stripe<br/>restricted read-only key"]
  end

  subgraph fns["Functions, codebase simplcrm"]
    triggers["crmOnUserCreated<br/>crmOnProfileWritten<br/>crmActivity-*"]
    erase["crmOnUserDeleted<br/>eraseCrmAccount"]
    daily["crmDailyRefresh<br/>(refreshSchedule)"]
    hook["crmStripeWebhook"]
    api["crmPortalApi<br/>dispatcher + gate"]
    mcp["crmMcp<br/>MCP + OAuth"]
    wake["crmWakeUp<br/>(wakeUp.schedule)"]
  end

  subgraph crm["crm* collections (server only)"]
    accounts[("crmAccounts")]
    billing[("crmBilling")]
    work[("crmNotes<br/>crmFollowUps")]
    stats[("crmStats<br/>crmDailyStats")]
    wakes[("crmWakeUps")]
    oauth[("crmMcp*")]
  end

  web["Web app<br/>Hosting target crm"]
  agent["Your agent"]

  auth --> triggers
  profiles --> triggers
  activity --> triggers
  auth --> erase
  triggers --> accounts
  erase --> accounts
  erase --> billing
  erase --> work
  stripe --> daily
  stripe --> hook
  daily --> billing
  hook --> billing
  billing --> accounts
  daily --> accounts
  daily --> stats
  hook --> stats

  web --> api
  api --> accounts
  api <--> work
  api --> stats
  api <--> oauth
  agent -- "/mcp via Hosting" --> mcp
  mcp <--> oauth
  mcp -- "same dispatcher" --> api
  wake --> accounts
  wake --> wakes
  wake -- "ids and reasons" --> agent
```

The `crmMcp` arrow to the dispatcher is an in-process call: the MCP tools call
`dispatchCrmApi` directly, not the `crmPortalApi` endpoint.

## Collections and who writes them

Every collection below is server-only. The rules in `firestore.rules.example` deny all
client access; the functions use the Admin SDK.

| Collection | Holds | Written by | Erased with an account |
| --- | --- | --- | --- |
| `crmAccounts/{uid}` | The projection: one record per Auth user who is not an operator | The projector (`accounts.ts`), from `crmOnUserCreated`, `crmOnProfileWritten`, `crmActivity-*`, `crmStripeWebhook`, `crmDailyRefresh` and `rebuild-projections.mjs`. Deleted by the projector when Auth has no such user, or when the user is an operator. | yes |
| `crmBilling/{uid}` | The shaped Stripe copy: each of the user's customers and their subscriptions | `syncAllStripeBilling` (daily refresh, rebuild script with a key) replaces every document; `syncStripeCustomer` (webhook) merges one customer. Only ever written for a uid Firebase Auth has; deleted by the daily refresh when the user has gone. | yes |
| `crmNotes/{id}` | Append-only notes (`accountId`, `body`, `createdAt`, `createdByUid`) | `createNote`, from the web app or `crm_add_note` | yes |
| `crmFollowUps/{id}` | Pending follow-ups (`accountId`, `title`, `reason`, `dueAt`, `createdVia`, ...) | `addFollowUp` creates, `completeFollowUp` deletes | yes |
| `crmStats/revenue` | Monthly recurring revenue: amounts and counts only | `refreshCrmRevenue`, from the daily refresh and (best effort) the webhook | nothing to erase |
| `crmDailyStats/{date}` | One document of counts per local day, for Growth | `recordCrmDailyStats`, daily refresh | nothing to erase |
| `crmWakeUps/{date}` | The day's wake-up claim and outcome | `crmWakeUp` | nothing to erase |
| `crmMcpClients/{clientId}` | Registered OAuth clients | `POST /oauth/register`; the token exchange extends its expiry | operator data only |
| `crmMcpAuthRequests/{id}` | Consent requests and their hashed codes | `/oauth/authorize`, Approve/Deny, the token exchange | operator data only |
| `crmMcpGrants/{id}` | What the operator approved, and revocation | the token exchange; Revoke on Settings | operator data only |
| `crmMcpTokens/{sha256}` | Hashed access and refresh tokens | the token exchange; deleted by Revoke | operator data only |

Every `crmMcp*` document carries `expiresAt`, the field the TTL policies in
`firestore.indexes.json` delete by; [mcp.md](mcp.md#expiry) lists each lifetime.

SimplCRM never writes to your own collections, to Firebase Auth users (apart from the
`crmAdmin` claim that `set-admin-claim.mjs` sets on the operator), or to Stripe.

## The projection is a rebuildable read model

`crmAccounts` is derived, never the system of record. `buildCrmAccount` is a pure
function of the Auth user, the profile document, the activity summary, the Stripe copy,
the clock and the health configuration. Every write replaces the whole document.

Two paths keep it current:

- **Live, per user.** An Auth sign-up, a profile change, a Stripe webhook event (with
  `stripe.webhook` on): each refreshes one record in full. A new activity document takes
  a shortcut, `recordActivity`, which moves the first/last activity bounds and adds one
  to the counts inside a transaction, without recounting. Its time is the document's
  `timestampField` when that holds a Timestamp, the same field the rebuild counts by,
  and the trigger's event time otherwise; it adds to the 30-day count only when that
  time falls inside the last 30 days.
- **Daily, everyone.** `crmDailyRefresh` lists every Auth uid and the ids of every
  stored record and Stripe copy, and refreshes each, ten at a time. This is what repairs
  a trigger that failed or a retried trigger that counted twice, and what moves health
  and trial states as the days pass. An id Auth does not have is a user who has gone,
  and refreshing it deletes the record and the Stripe copy.

**Operators are not customers.** The web app signs in with the project's own Firebase
Auth, so every operator is also an Auth user. The projector keeps no record for a user
whose Auth email is on `operatorEmails` (and deletes one it finds), so operators are
left out of the customer list, the counts, the daily stats and the attention list.
Monthly recurring revenue is read from Stripe directly, so an operator's own test
subscription there still counts towards it.

Because of this, it is always safe to run `scripts/rebuild-projections.mjs`: after a
config change, after a hand edit, or when a screen refuses a malformed record.

Reads are strict. `store.ts` refuses a record that does not have the shape the projector
writes, and refuses to answer at all past the limits below, rather than show a partial
list that looks complete.

## Limits

Every screen and tool reads the whole customer base at once, which keeps the attention
list, the counts and the filters exact with no pagination and no indexes beyond
Firestore's automatic ones. That holds up to these limits, which are product limits
rather than unfinished paging:

| Limit | Value | Past it |
| --- | --- | --- |
| Customer records | 2000 | Home, Customers, Growth, Settings and the `crm_today`, `crm_count_customers`, `crm_list_customers` and `crm_status` tools refuse to answer. A single customer still opens (`getCustomer`, `crm_get_customer`), and notes and follow-ups can still be written. |
| Pending follow-ups, across all customers | 2000 | Home, Customers and Growth, and the `crm_today`, `crm_count_customers` and `crm_list_customers` tools, refuse to answer. Completing follow-ups that are done brings the total back under. |
| Notes per customer | 500 | A new note on that customer is refused. |
| Pending follow-ups per customer | 50 | A new follow-up on that customer is refused. |
| Wake-up | as the attention list | The morning wake-up records `list_failed` and sends nothing. |

The refusal is a `failed-precondition` error whose message names the limit, its value,
why nothing is shown and what to do, and carries `details: { limit, max }`. The web app
reads `details` and shows a fixed sentence for it; an MCP tool returns the message as an
error result the agent can relay. Neither carries a document path or an id. The limits
are constants in `functions/src/crm/store.ts` (`CRM_ACCOUNT_LIMIT`,
`CRM_PENDING_FOLLOW_UP_LIMIT`) and `mutations.ts`. Raising them is possible while each
read stays within a function's memory and time, but the honest fix beyond a few
thousand customers is paging the screens and the tools, which v0.1 does not do.

## The API: one dispatcher and one gate

The web app talks to one callable, `crmPortalApi`, with an `operation` field. The MCP
tools call the same dispatcher (`dispatchCrmApi` in `api.ts`) in process. Operations:

| Operation | Web app | MCP tools |
| --- | --- | --- |
| `session`, `status` | yes | yes (`crm_status`) |
| `today` | yes | yes (`crm_today`) |
| `listCustomers` | yes | yes (`crm_count_customers`, `crm_list_customers`) |
| `getCustomer` | yes | yes (`crm_get_customer`) |
| `createNote`, `addFollowUp`, `completeFollowUp` | yes | yes |
| `settings`, `growthHistory`, `revenueStatus` | yes | no |
| `describeMcpConnection`, `approveMcpConnection`, `denyMcpConnection` | yes | never |
| `listMcpConnections`, `revokeMcpConnection` | yes (Settings) | never |

In order, for every request:

1. **The gate** (`assertCrmAdmin` in `auth.ts`) runs before the request body is looked
   at. The caller must be signed in, with an email on `operatorEmails`, `email_verified`
   exactly `true`, and the `crmAdmin` claim exactly `true`. Every failure after sign-in
   gets the same code and message, so a caller cannot tell which check failed.
2. **Parsing.** The operation must be known, unknown keys are refused rather than
   ignored, required keys must be present, and ids are checked before they reach a
   document path.
3. **The store call**, with `now` read once per request by the shell.
4. **Error translation.** A deliberate `HttpsError` passes through; anything else becomes
   a generic `internal` error and the cause goes to the server log.

`api-types.ts` is the wire contract. Responses carry ISO date strings and explicit `null`,
never an absent field. The web app mirrors it in `web/src/lib/types.ts`.

## Dependency injection

Nothing under `functions/src/crm/` reads `config.ts`, a clock or the environment. Each
module takes what it needs as arguments and reaches Firestore, Auth and Stripe through
small adapters at the bottom of the file, resolved lazily. `functions/src/index.ts` is
the only file that reads the configuration, binds secrets and wires the real adapters
together. This is what lets every rule be unit tested in plain Node with fakes, and why
`npm test` needs no Firebase project, network or secrets.

The wiring itself is tested end to end: `npm run test:e2e` loads `index.ts` in the
Firebase Functions emulator, with Auth and Firestore emulated too, and drives the
triggers, `crmPortalApi`, the daily refresh and the MCP server over real HTTP, the MCP
part with the official SDK client through the `firebase.json` rewrites. It runs in the
project `demo-simplcrm-e2e`, the one place where the functions take the test
configuration in `functions/src/emulator-config.ts` instead of `config.ts`. See
[CONTRIBUTING.md](../CONTRIBUTING.md#functions).

## Extension points

### Adding an activity source

No code: add an entry to `config.activity`, add its two composite indexes, deploy, then
run `rebuild-projections.mjs` so existing users are counted. See
[configuration.md](configuration.md#activity).

### Adding a new kind of source

For data that is not a stream of Firestore documents (another billing provider, a
product database outside Firebase), follow the Stripe pattern:

1. Read the source into a shaped copy in a `crm*` collection keyed by uid, from the daily
   refresh and optionally a webhook, as `billing.ts` does with `crmBilling`. Store it
   only for a uid Firebase Auth has, and delete it when the user has gone, so an erased
   user stays erased.
2. Derive the fields from that copy with a pure function and pass the result into
   `buildCrmAccount`. A new projection field goes on `CrmAccount` (`types.ts`), is read
   strictly in `store.ts`, and bumps `CRM_PROJECTION_VERSION`.
3. Add the source to `describeSources` in `status.ts`, with `not_connected` wording that
   tells the agent the data is unknown rather than zero.
4. Delete the copy in `eraseCrmAccount`, and add the collection to
   `firestore.rules.example` and to `rules.emulator.test.ts`.
5. Add any configuration to `SimplCrmConfig` with a doc comment, a safe default and a
   check in `configProblems`, and document it in `configuration.md`.

### Adding a tool

1. If the tool needs a new operation, add it to the dispatcher first: `CrmApiRequest`,
   `OPERATION_KEYS` and `REQUIRED_KEYS` in `api.ts`, its response type in `api-types.ts`
   (and the web mirror), and a case in the gate table in `api.test.ts`.
2. Decide on purpose whether an agent may reach that operation. If so, add it to
   `MCP_REACHABLE_OPERATIONS` in `mcp-tools.ts`. Consent and connection operations must
   never be added; `mcp-tools.test.ts` pins which operations are unreachable.
3. Add a `ToolSpec` to `TOOLS`: a name, a description written for a model, an
   `inputSchema` with `additionalProperties: false`, accurate annotations, and a `run`
   that builds the request field by field and calls `call(...)`.
4. Update `mcp-tools.test.ts`: the "exactly the eight tools" test, `VALID_ARGUMENTS`, and
   a test that the tool reaches only reachable operations. Update [mcp.md](mcp.md) and the
   README table.

The catalogue is deliberately small. A tool must not do anything an operator cannot do
in the web app.

## Account erasure

`eraseCrmAccount(uid)` (in `mutations.ts`, exported from `functions/src/index.ts`)
deletes everything SimplCRM holds about one user: `crmAccounts/{uid}`, `crmBilling/{uid}`,
and every note and follow-up whose `accountId` is the uid, in batches of 400. It is
idempotent.

SimplCRM calls it itself from `crmOnUserDeleted` whenever a Firebase Auth user is
deleted. Call it from your own delete-account flow too if that flow removes a user's data
before, or instead of, deleting their Auth user. Erase after the Auth user is gone where
you can: a projection refresh that runs while the user still exists can write the record
back, and the next daily rebuild is then what removes it.

The helper lives in the `simplcrm` Functions codebase, which is a separate npm package
from your own functions. To call it from your flow, either add a small function to
`functions/src/index.ts` that calls it (for example a callable your backend invokes), or
copy `mutations.ts` with its imports into your codebase. Deleting the Auth user is enough
on its own.

Erasure sticks. The Stripe sync never stores a copy for a uid Firebase Auth does not
have, whether it comes from the daily sync or from the webhook, and the daily refresh
deletes any Stripe copy whose user has gone. A Stripe customer whose metadata still names
the erased uid is skipped and counted (`customersWithoutUser`), never stored. If you
erase a user's CRM data while their Auth user still exists, the next refresh rebuilds
the record and the Stripe copy from source, as it would for any live user.

The OAuth collections describe only the operator, and the revenue and daily stats hold
counts only, so erasure has nothing to delete there.

# SimplCRM backend: a guide for contributors and coding agents

Everything under `functions/src/crm/` is domain logic. It reads no config
file, no clock and no environment: every module receives what it needs as
arguments, and Firestore, Auth and Stripe are reached through small adapters
at the bottom of each file. `../index.ts` is the only place that reads
`../config.ts` and wires the real adapters together. Keep it that way, and
every rule stays testable in plain node.

## Map

| Module | Job |
| --- | --- |
| `accounts.ts` | Builds `crmAccounts/{uid}` from Firebase Auth, the optional profile document, the configured activity sources and the Stripe copy. `buildCrmAccount` is pure. |
| `billing.ts` | Reads Stripe (read-only) into `crmBilling/{uid}` and derives the commercial state (`deriveBilling`, pure). |
| `backfill.ts` | Rebuilds every record: Auth uids plus existing record ids, ten at a time. |
| `health.ts` | `never_active`, `active`, `quiet`, `dormant` from the last activity. |
| `time.ts` | Calendar days in `config.timeZone`, daylight saving included. |
| `views.ts` | Pure builders for Today, the customer list and the customer detail. |
| `store.ts` | Bounded, fail-closed Firestore reads that feed `views.ts`. |
| `mutations.ts` | Notes (append-only), follow-ups, and `eraseCrmAccount`. |
| `revenue.ts` | Monthly recurring revenue from Stripe, stored at `crmStats/revenue`. |
| `daily-stats.ts` | One `crmDailyStats/{date}` document of counts per day, for Growth. |
| `status.ts` | Projection freshness, today's wake-up and the configured sources. |
| `wake-up.ts` | The morning webhook to the builder's agent. |
| `auth.ts` | The operator gate. |
| `api.ts`, `api-types.ts` | The one callable dispatcher and its wire contract. |
| `mcp-*.ts` | The MCP server: protocol, tools, HTTP routes, OAuth (with expiry, the registration cap, and listing and revoking connections) and its stores. |

## Rules that hold the design up

- **`auth.ts` is the whole gate, and it runs before the request is parsed.**
  A caller must be on `config.operatorEmails`, have a verified email and carry
  the `crmAdmin` claim set to exactly `true`. Every failure after sign-in gets
  the same code and message, so a caller cannot tell which check failed.
  `api.test.ts` asserts the gate operation by operation; keep it passing.
- **`api-types.ts` is the contract with the web app.** `web/src/lib/types.ts`
  mirrors it. Change both in the same pull request; `npm run typecheck`
  compares the two (`contract/web-mirror.ts`). Responses carry ISO
  strings and explicit `null`, never an absent field.
- **The projection is derived, never the system of record.** The daily
  rebuild recomputes every record from source, so a trigger that missed or
  counted twice is repaired the next morning. Firebase Auth is the roster: a
  record exists exactly while its Auth user does, and never for an operator
  (`config.operatorEmails`), who signs in through the same Auth. The Stripe
  copy is never written for a uid Auth does not have.
- **Hard limits fail honestly.** Past 2000 accounts or 2000 pending
  follow-ups, `store.ts` refuses with `crmLimitError`: a message naming the
  limit and `details` the web app reads. See Limits in `docs/architecture.md`.
- **"Not tracked" is not zero.** With no activity source, `productHealth` and
  the activity counts are `null`; with Stripe off, everyone is `signup`.
  `status.ts` says so, and `crm_status` passes it to the agent.
- **SimplCRM never writes to Stripe.** It needs a restricted read-only key.
- **Exactly eight MCP tools.** They call `dispatchCrmApi` and may only reach
  `MCP_REACHABLE_OPERATIONS`. The consent and connection operations
  (`listMcpConnections`, `revokeMcpConnection`) stay off that list, so an agent
  can never approve, list or revoke a connection; `mcp-tools.test.ts` pins the
  unreachable list. `mcp-sdk.test.ts` checks the server against the official MCP SDK
  client over real HTTP.
- **The wake-up sends ids and reasons only**, claims the day before it posts
  so it never sends twice, and retries only a call that provably never left
  the server (DNS failure, refused connection). Logs carry counts and codes,
  never the URL, the key or an account id.
- **Every CRM collection is server-only.** Builders merge
  `firestore.rules.example` into their own rules; SimplCRM never deploys
  rules or indexes itself.
- **Erasure** (`eraseCrmAccount`) deletes the record, the Stripe copy, notes
  and follow-ups. It runs when an Auth user is deleted, and is exported for a
  builder's own delete-account flow.

## Adding things

- A new portal operation: add it to `CrmApiRequest`, `OPERATION_KEYS` and
  `REQUIRED_KEYS` in `api.ts`, its response type to `api-types.ts` (and to
  `web/src/lib/types.ts` and `contract/web-mirror.ts`), and a case to the
  gate table in `api.test.ts`. Decide on purpose whether an agent
  may reach it.
- A new projection field: add it to `CrmAccount` (`types.ts`), set it in
  `buildCrmAccount`, read it strictly in `store.ts`, and bump
  `CRM_PROJECTION_VERSION`.
- A new config value: add it to `SimplCrmConfig` with a doc comment and a
  safe default, check it in `configProblems`, and pass it in from `index.ts`.

## Checks

From `functions/`: `npm run typecheck`, `npm run lint`, `npm test`. Two
suites need the emulators (the Firebase CLI and Java 21 on `PATH`) and skip
inside `npm test`, so it stays self-contained: `npm run test:emulator` for the
Firestore rules, and `npm run test:e2e`, which loads `../index.ts` in the
Functions emulator with `../emulator-config.ts` and drives the triggers, the
gate and the MCP flow over HTTP (`../e2e/`). A change to what `../index.ts`
deploys, or to how a trigger or route behaves, should keep that suite passing.

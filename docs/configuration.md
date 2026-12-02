# Configuration

Everything that differs from one product to the next lives in one typed object,
`config` in [`functions/src/config.ts`](../functions/src/config.ts). Only
`functions/src/index.ts` (and `global-options.ts`, for the region) reads it; the domain
modules under `functions/src/crm/` receive the values they need as arguments.

Secrets never go in this file. They are Firebase secrets: `STRIPE_API_KEY`,
`STRIPE_WEBHOOK_SECRET`, `WAKE_WEBHOOK_URL` and `WAKE_WEBHOOK_KEY` (see
[setup.md](setup.md#7-set-the-secrets)).

## The load-time check

`configProblems(config)` lists every reason the configuration cannot be deployed, and
`index.ts` throws when the list is not empty. The shipped example values fail it on
purpose (`you@example.com` and `https://crm.example.com`), so a deploy that skipped this
file stops before it reaches Firebase. The checks are listed with each field below.

After any change: `cd functions && npm run typecheck && npm test`, then deploy with
`firebase deploy --only functions:simplcrm`. After a change to `users` or `activity`,
also run `scripts/rebuild-projections.mjs` (see [setup.md](setup.md#11-build-the-records-for-the-first-time)).

## Fields

### `operatorEmails`

`readonly string[]`. Default `["you@example.com"]`, which the check refuses.

Who may sign in to the web app and approve an agent over MCP. A caller passes the gate
only if their verified token carries an address on this list (compared trimmed and lower
case), `email_verified` is `true`, and the `crmAdmin` custom claim is exactly `true`. The
claim is granted with `scripts/set-admin-claim.mjs`, which itself refuses any address
not on this list.

The list is in code on purpose: changing who can read every customer record takes a
commit and a deploy.

Operators are not customers. The web app signs in with your project's own Firebase Auth,
so each operator is also an Auth user; SimplCRM keeps no customer record for a user whose
Auth email is on this list, so operators never appear in the customer list, the counts,
the daily stats or the attention list. Adding an address removes that user's record at
the next refresh; removing one brings it back.

Checks: not empty; every entry looks like an email address; no entry is the example.

```ts
operatorEmails: ["founder@acme.example", "ops@acme.example"],
```

### `region`

`string`. Default `"us-central1"`.

Where every function runs (`setGlobalOptions`, and the Auth triggers). It must also be
written in the three Hosting rewrites in `firebase.json` and in `VITE_FUNCTIONS_REGION`
for the web app; a mismatch there shows up as 404s.

Check: a Cloud Functions region id, lower case, such as `us-central1`, `europe-west2` or
`northamerica-northeast1`. The check catches a blank value or a typo in the shape; it
does not know which regions exist, so a well-formed but unknown region still fails at
deploy.

```ts
region: "europe-west1",
```

### `timeZone`

`string`, an IANA time zone. Default `"UTC"`.

What "today" means: the Today list's day boundary, follow-up due dates, the
`crmDailyStats` date keys, the wake-up's `date`, and the time zone of both schedules.
Days with a clock change are handled. The MCP server instructions tell the agent which
zone is in use.

Check: must be a zone `Intl.DateTimeFormat` accepts.

```ts
timeZone: "Europe/Berlin",
```

### `currency`

`string`, a three-letter ISO 4217 code in lower case. Default `"usd"`.

The currency monthly recurring revenue is summed in. Subscriptions in another currency
are counted separately and named in the revenue record, never converted. Plans on a
customer keep their own currency.

Check: matches `^[a-z]{3}$`.

```ts
currency: "eur",
```

### `users`

```ts
users: {
  collection: string | null;
  fields: { email?: string; displayName?: string; createdAt?: string; source?: string };
}
```

Default: collection `"users"`, each field named after itself.

Firebase Auth is always the roster: one `crmAccounts` record per Auth user, existing
exactly while the Auth user does. A profile collection keyed by uid
(`<collection>/{uid}`, top level) is optional enrichment. Each entry in `fields` names a
field on that document; a dotted path such as `"profile.name"` reads a nested field.
Leave a field out to ignore it.

| Field | Effect |
| --- | --- |
| `email` | Used only when the Auth user has no email address. Auth always wins. |
| `displayName` | Preferred over the Auth display name when set. |
| `createdAt` | A Timestamp, used only when Auth has no creation time. |
| `source` | A short string saying where the user came from, for example an ad campaign. Kept only when it is 1 to 60 characters, starts with a letter or digit, and uses letters, digits, spaces and `_ . : / -`; anything else is stored as null. `crm_count_customers` counts sign-ups per source. |

With a collection set, `crmOnProfileWritten` refreshes a record when a profile document
is created, deleted, or changes one of these fields; writes to other fields are skipped.
Set `collection: null` when you have no profile documents: names then come from Auth
only and `crm_status` reports `user_profiles` as `not_connected`.

Checks: `collection` is a collection id; each field is a field path.

```ts
users: {
  collection: "profiles",
  fields: { displayName: "fullName", source: "signup.utmCampaign" },
},
```

### `activity`

`readonly ActivitySource[]`. Default `[]`.

What counts as product activity. Each new document in a listed collection is one
activity by the user it names.

```ts
type ActivitySource = {
  collection: string;          // collection id, e.g. "orders"
  collectionGroup?: boolean;   // query every collection with this id, wherever nested
  userIdField: string;         // field holding the Firebase Auth uid
  timestampField: string;      // Timestamp field: when the activity happened
  triggerDocument?: string;    // document path the live trigger listens on
};
```

For each source:

- One trigger is deployed, `crmActivity-<collection>`, on `triggerDocument` (default
  `"<collection>/{docId}"`). It adds one to the user's total, adds one to the 30-day
  count when the activity falls in the last 30 days, and moves their first/last
  activity. The activity's time is the new document's `timestampField`, the same field
  the rebuild counts by, so the live count and the morning recount agree; when the
  document has no Timestamp there, the trigger's event time is used instead.
- The daily rebuild recounts from source using `timestampField`: the total, the count in
  the last 30 days, and the earliest and latest value. This repairs anything a trigger
  missed or counted twice. A document without a Timestamp in `timestampField` counts
  towards the total but not towards the 30-day count or the first/last dates.
- Because both read `timestampField`, a client that can write that field can move the
  user's activity dates. Write it on the server, or with a rule that pins it to
  `request.time`, if that matters to you.
- Two composite indexes are needed, `(userIdField ASC, timestampField ASC)` and
  `(userIdField ASC, timestampField DESC)`. The exact JSON is in
  [setup.md](setup.md#6-add-the-indexes).

`userIdField` must hold the uid as a string (up to 128 characters, no `/`); a document
whose value is not one is ignored.

With `collectionGroup: true`, `triggerDocument` is required, for example
`"projects/{projectId}/messages/{messageId}"`.

An empty list is valid: product health is then not tracked (below).

Checks: `collection` is a collection id; both fields are field paths; a collection
group has a `triggerDocument`; a `triggerDocument` has an even number of segments and
ends in `<collection>/{id}`.

```ts
activity: [
  { collection: "orders", userIdField: "userId", timestampField: "createdAt" },
  {
    collection: "messages",
    collectionGroup: true,
    userIdField: "authorId",
    timestampField: "sentAt",
    triggerDocument: "projects/{projectId}/messages/{messageId}",
  },
],
```

### `stripe`

```ts
stripe: { enabled: boolean; match: "metadata" | "email"; metadataKey: string; webhook: boolean }
```

Default `{ enabled: false, match: "metadata", metadataKey: "firebaseUid", webhook: false }`.

With `enabled: true`, SimplCRM reads Stripe with a restricted read-only key
(`STRIPE_API_KEY`) during `crmDailyRefresh` and computes monthly recurring revenue. It
never writes to Stripe. With `enabled: false`, nothing reads Stripe and billing is not
tracked (below).

`webhook` is opt-in. With `webhook: true` (and `enabled: true`), SimplCRM also deploys
`crmStripeWebhook`, which needs the secret `STRIPE_WEBHOOK_SECRET` and an endpoint in
the Stripe dashboard (see [setup.md](setup.md)); a subscription change or a failed
payment then reaches the record within seconds. With `webhook: false` the function and
its secret do not exist, a deploy asks only for `STRIPE_API_KEY`, and Stripe changes
arrive with the next morning's refresh. `crm_status` says which.

Checks: with `match: "metadata"`, `metadataKey` is a valid key; `webhook: true` needs `enabled: true`.

```ts
stripe: { enabled: true, match: "email", metadataKey: "firebaseUid", webhook: false },
```

#### How Stripe customers are matched to users

The daily sync lists every customer, every subscription (all statuses) and every
product, ties each customer to a Firebase uid, and stores the result per user in
`crmBilling/{uid}`. A customer is tied:

- **`match: "metadata"`**: by `metadata[metadataKey]` on the customer. If the customer
  has none, the first of its subscriptions that carries the key is used. The value is
  taken as the uid (trimmed; a value containing `/` is ignored). Set it when you create
  the customer or the Checkout Session, for example
  `metadata: { firebaseUid: user.uid }`.
- **`match: "email"`**: by the customer's email address, lower case, against the email
  addresses of your Firebase Auth users.

A customer that maps to nobody is skipped and counted (`unmatchedCustomers` in the
`crm.stripe.synced` log line and in the rebuild script's output), never guessed. So is a
customer whose metadata names a uid Firebase Auth does not have
(`customersWithoutUser`): nothing is stored for a deleted user, so an erased account
stays erased. Deleted
customers are skipped. A user with several Stripe customers keeps all of them; the most
current subscription decides their state.

The commercial state comes from the most current subscription, ranked `active`, then
`trialing`, then `past_due` or `unpaid`, then `canceled` or `paused`, newest first within
a rank:

| Stripe subscription | `commercialState` | `commercialEndsAt` |
| --- | --- | --- |
| `active` | `paying` | end of the current period |
| `trialing` | `trial` | end of the trial |
| `past_due`, `unpaid` | `grace_period` | null |
| `canceled`, `paused` (nothing live) | `lapsed` | null |
| `incomplete`, `incomplete_expired`, or no subscription | `signup` | null |

`plan` is the first subscription item's unit amount times its quantity (minor units),
its currency and interval, and the product's name (or the price's nickname). Metered and
tiered prices give no plan.

### `health`

```ts
health: { activeThroughDays: number; quietThroughDays: number }
```

Default `{ activeThroughDays: 7, quietThroughDays: 13 }`.

Product health from the time since the last activity:

| `productHealth` | Condition (defaults) |
| --- | --- |
| `never_active` | no activity at all |
| `active` | last activity at most `activeThroughDays` days ago (7 x 24 hours) |
| `quiet` | less than `quietThroughDays + 1` days ago (under 14 days) |
| `dormant` | from `quietThroughDays + 1` days (14 days) |

A paying customer who is `dormant` appears on the Today list as `dormant_paying`.

Checks: both are whole numbers, `activeThroughDays` is zero or more, and
`quietThroughDays` is at least `activeThroughDays`.

```ts
health: { activeThroughDays: 3, quietThroughDays: 10 },
```

### `refreshSchedule`

`string`, a cron expression in `timeZone`. Default `"0 5 * * *"` (05:00 every day).

When `crmDailyRefresh` runs: refresh the Stripe copy, rebuild every record (health and
trial states move with the clock), compute monthly recurring revenue, and write the day's
`crmDailyStats` document. A Stripe failure is logged and the rebuild still runs on the
copy from the day before.

```ts
refreshSchedule: "30 4 * * *",
```

### `wakeUp`

```ts
wakeUp: { enabled: boolean; schedule: string; sendKey: boolean }
```

Default `{ enabled: false, schedule: "0 9 * * *", sendKey: true }`.

| Field | Effect |
| --- | --- |
| `enabled` | Deploy `crmWakeUp`. Needs the secret `WAKE_WEBHOOK_URL`. |
| `schedule` | A cron expression in `timeZone`. Run it after `refreshSchedule`, so the list is built from fresh records. |
| `sendKey` | Bind `WAKE_WEBHOOK_KEY` and send it as `Authorization: Bearer <key>`. Set `false` for a trigger URL that carries its own token; the secret is then not needed. |

Details in [wake-up.md](wake-up.md).

```ts
wakeUp: { enabled: true, schedule: "0 8 * * 1-5", sendKey: true },
```

### `mcp`

```ts
mcp: {
  origin: string;
  serverName: string;
  serverTitle: string;
  productDescription: string;
  extraRedirectUris: readonly string[];
}
```

Default `{ origin: "https://crm.example.com", serverName: "simplcrm", serverTitle:
"SimplCRM", productDescription: "", extraRedirectUris: [] }`.

| Field | Effect |
| --- | --- |
| `origin` | The public origin the web app is served on, `https`, no path, no trailing slash. It is the OAuth issuer; the MCP resource is `<origin>/mcp` and the consent screen `<origin>/connect`. Changing it means every agent connects again. |
| `serverName` | The server's machine name in `initialize`. Lower-case letters, digits and hyphens. |
| `serverTitle` | The title clients show, also the protected-resource name. |
| `productDescription` | One or two sentences about your product, placed at the top of the server instructions so the agent knows whose customers these are. |
| `extraRedirectUris` | OAuth callback addresses allowed in addition to the built-in ones (Claude's and Cursor's published callbacks, and any loopback address), as exact strings: an `https` address or an app's own scheme such as `cursor://anysphere.cursor-mcp/oauth/callback`. The web app reads the allowed address from the server, so nothing else needs editing. See [mcp.md](mcp.md#redirect-addresses). |

Checks: `origin` is a bare `https` origin and not the example; `serverName` matches
`^[a-z0-9][a-z0-9-]{0,62}$`; every `extraRedirectUris` entry is a canonical URL with no
fragment or user name, not plain `http`, and not a scheme such as `javascript:`,
`data:` or `file:`.

```ts
mcp: {
  origin: "https://acme-crm.web.app",
  serverName: "acme-crm",
  serverTitle: "Acme CRM",
  productDescription: "Acme is a shared calendar for small teams; customers are team owners.",
  extraRedirectUris: [],
},
```

## What "not tracked" means

A source that is not configured is unknown, not zero. SimplCRM keeps the two apart all
the way to the agent.

**No activity source (`activity: []`).**

- `productHealth`, `activityCount` and `recentActivityCount` are `null` on every record,
  and `firstActivityAt`/`lastActivityAt` are null.
- `dormant_paying` never appears on the Today list.
- `crm_count_customers` counts every account under `byProductHealth.unknown`.
- `crm_status` reports the `activity` source as `not_connected` and tells the agent to
  report health as unknown, never as zero.
- The daily stats record `activeAccounts: null`, not `0`.
- The web app shows "Not tracked" instead of a number, on Growth's Active total among
  other places.

**Stripe off (`stripe.enabled: false`).**

- Every account is `signup`, with no plan, trial dates or `stripeCustomerId`.
- No `grace_period`, `trial_ending` or `new_subscription` items appear on the Today list.
- Monthly recurring revenue is not computed; the revenue record stays empty and daily
  stats record `mrrAmount: null`.
- `crm_status` reports `stripe` as `not_connected` and tells the agent to report billing
  as unknown, never as zero.

**No profile collection (`users.collection: null`).** Names come from Firebase Auth only,
`source` is null for everyone, and `crm_status` reports `user_profiles` as
`not_connected`. With a profile collection, `crm_status` lists each configured field and
what it is read for.

**Always not tracked in v0.1:** Stripe Checkout sessions and abandoned checkouts.
`crm_status` says so when Stripe is connected.

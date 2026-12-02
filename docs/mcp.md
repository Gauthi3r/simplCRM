# The MCP server

The MCP server is SimplCRM's main interface. It runs in the `crmMcp` function behind
your web app's own origin (`config.mcp.origin`), and Hosting rewrites three paths to it:

| Path | What it is |
| --- | --- |
| `POST /mcp` | MCP over Streamable HTTP, bearer token only |
| `/oauth/register`, `/oauth/authorize`, `/oauth/token` | The OAuth 2.1 authorisation server |
| `/.well-known/oauth-protected-resource[/mcp]`, `/.well-known/oauth-authorization-server` | Discovery metadata (RFC 9728, RFC 8414) |

The server is stateless and tools-only: each POST carries one JSON-RPC message and gets
one JSON response. There is no session id and no server-to-client stream (`GET` and
`DELETE` on `/mcp` answer 405). It implements `initialize`, `ping`, `tools/list` and
`tools/call`, and accepts the protocol versions `2025-11-25`, `2025-06-18` and
`2025-03-26`.

## Connecting a client

The server address is `<mcp.origin>/mcp`, for example `https://acme-crm.web.app/mcp`.

**Claude (web, phone, desktop).** Add a custom connector with that address. No client id
or secret is needed. Claude registers itself, opens your Connect screen, and returns
after you press Approve. Every Claude app uses the same callback,
`https://claude.ai/api/mcp/auth_callback`, which is built in.

**Claude Code.**

```bash
claude mcp add --transport http simplcrm https://acme-crm.web.app/mcp
```

Then run `/mcp` in Claude Code to sign in. It uses a loopback callback, which is allowed
without configuration.

**Cursor.** Add the server address in Cursor's MCP settings. The desktop app returns to
a loopback address (`http://localhost:8787/callback`) and Cursor's web and cloud agents
to `https://www.cursor.com/agents/mcp/oauth/callback`; both are built in. Some older
Cursor installs still register `cursor://anysphere.cursor-mcp/oauth/callback`; if
registration fails naming that address, add it to `mcp.extraRedirectUris` (below).

**Any other MCP client** that implements MCP's authorisation profile works the same way,
as long as its callback is allowed (below). A client with no OAuth support cannot connect:
there are no static API keys.

### What a client does, step by step

1. `POST /mcp` with no token gets `401` and
   `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp", scope="crm"`.
2. The client reads the protected-resource metadata, then the authorisation server
   metadata at `<origin>/.well-known/oauth-authorization-server`. Issuer is the bare
   origin; the only scope is `crm`; grant types are `authorization_code` and
   `refresh_token`; PKCE method `S256`; token endpoint auth methods `none`,
   `client_secret_post` and `client_secret_basic`.
3. **Dynamic client registration** (RFC 7591): `POST /oauth/register` with
   `redirect_uris` (1 to 5 addresses, each on the allow-list) and optionally
   `client_name` (one line, up to 100 characters) and `token_endpoint_auth_method`
   (default `client_secret_basic`, which returns a `client_secret`). Registration is open
   to anyone by design; the allow-list and the Approve step are what protect it. It is
   capped: once 20 clients registered in the last hour have not been approved,
   registration answers `429` with `error: "temporarily_unavailable"` and
   `Retry-After: 3600` until the hour rolls on. A registration whose addresses are all
   built-in callbacks (Claude's or Cursor's `https` callback) is exempt and never
   counted, so a flood of other registrations cannot lock you out of connecting Claude
   or Cursor's web agents: such a client can only ever hand a code to those services,
   and only after you approve. Loopback and configured addresses stay capped, so in the
   worst case Claude Code or the Cursor desktop app waits out the hour.
4. **Authorisation with PKCE**: the client sends the operator's browser to
   `GET /oauth/authorize` with `response_type=code`, `client_id`, `redirect_uri` (one it
   registered), `code_challenge` and `code_challenge_method=S256`, and optionally
   `state` and `resource` (which must be `<origin>/mcp`). The server stores a request
   that lasts ten minutes and redirects to `<origin>/connect?request=<id>`. One client
   may hold five open requests at a time; a sixth within those ten minutes goes back to
   the client with `error=temporarily_unavailable`, so a registered client cannot make
   the server write without limit.
5. **Approve**: the operator signs in to the web app if needed, and the Connect screen
   shows the request. Approve and Deny are operations on `crmPortalApi`, so they pass the
   same operator gate as reading a customer. Approve sends the browser back to the
   client's `redirect_uri` with a `code` (valid two minutes, single use) and `state`;
   Deny sends `error=access_denied`.
6. **Token**: `POST /oauth/token` with `grant_type=authorization_code`, the `code`, the
   same `redirect_uri`, and the `code_verifier`. The response holds an access token
   (`sca_...`, one hour) and a refresh token (`scr_...`, 30 days).
7. **Refresh**: `grant_type=refresh_token` returns a new pair and retires the old refresh
   token. Presenting a retired refresh token again more than 30 seconds after it was
   rotated revokes the whole grant. Replaying an authorisation code also revokes what it
   produced.

Every token, code and client secret is stored as a SHA-256 digest. Every request to
`/mcp` re-runs the operator gate against the live Firebase Auth record, so removing the
`crmAdmin` claim, taking the address off `operatorEmails`, or disabling the user cuts
every connected client off on its next request.

### The Connect screen

The screen shows what the request claims and what the server checked:

- the client's name, labelled as what the app calls itself (anyone can register any
  name);
- **Returns to**: who the callback belongs to and its host, as the server classified it:
  Claude, Cursor, an app on this computer (loopback), or an app your configuration
  allows (`extraRedirectUris`, shown with its scheme). A configured address also shows a
  warning: it is legitimate when you added it, but a request you did not start would
  look the same, so approve it only if you know which app that is. Approve and Deny
  navigate only to an address on exactly that origin;
- when the request expires;
- what the connection can do (read today's list, the customer list and every customer
  record; add permanent notes; set and complete follow-ups) and cannot do (change
  anything in your product, Firebase or Stripe; send email or messages; approve other
  connections).

Opened from **Connected agents** in the avatar menu with no request, it shows the server
address and how a connection starts. The agents already connected are listed on
Settings.

### Redirect addresses

An authorisation code is only ever sent to an address on an exact-string allow-list.
Allowed without configuration, each being the callback its maker publishes for MCP
servers:

- `https://claude.ai/api/mcp/auth_callback`: Claude on the web, desktop and phone
  ([Claude's connector authentication docs](https://claude.com/docs/connectors/building/authentication));
- `https://www.cursor.com/agents/mcp/oauth/callback`: Cursor's web and cloud agents
  ([Cursor's MCP docs](https://cursor.com/docs/context/mcp), "Static redirect URL");
- any `http://` address on `localhost`, `127.0.0.1` or `[::1]`, any port and path: Claude
  Code, the Cursor desktop app, and other desktop clients and CLIs listening locally.

To allow another client, add its exact callback to `mcp.extraRedirectUris` in
`config.ts` and deploy. It can be an `https` address or an app's own scheme:

```ts
extraRedirectUris: [
  "https://agents.example.net/oauth/callback",
  "cursor://anysphere.cursor-mcp/oauth/callback",
],
```

The address must be in canonical form (as `new URL(address).href` prints it), with no
fragment and no user or password. Plain `http` (other than loopback, which is already
allowed) and schemes that run code or read files (`javascript:`, `data:`, `file:` and the
like) are refused when the functions load. When a client's callback is refused,
registration fails with `invalid_redirect_uri` and the error names the refused address,
which is the string to add.

Nothing in the web app needs editing for an added address. The Connect screen is told
the origin the request returns to (`returnsTo`, scheme and host for an app's own scheme)
by the server that checked it, and after Approve or Deny it navigates only to an
address on exactly that origin.

### Connected agents and revoking one

**Settings → Connected Agents** in the web app lists every connection you approved: the
name the app gave itself, when it connected and when it was last used. **Revoke** asks
once more, then withdraws the grant and deletes its access and refresh tokens, so the
agent's next request is refused and it has to connect again. The list and Revoke are
web app operations (`listMcpConnections`, `revokeMcpConnection`) behind the operator
gate; no MCP tool can reach them. To cut every client off at once, remove your
`crmAdmin` claim.

### Expiry

Every OAuth record carries `expiresAt`, and the TTL policies in `firestore.indexes.json`
let Firestore delete them once it passes (see [setup.md](setup.md)):

| Record | Expires |
| --- | --- |
| Connection request | ten minutes after it was made |
| Access token, refresh token | one hour, 30 days |
| Grant (a connection) | 30 days after it was made or last used, so an agent in use never lapses |
| Client | a day after registering if it was never approved; otherwise with its latest grant |

Nothing depends on the deletion for correctness: every check compares the dates itself.
The policies are still a required setup step ([setup.md](setup.md#6-add-the-indexes)),
because registration and connection requests are open to anyone and only the TTL
policies remove what they leave behind. Two caps bound how fast that grows: 20
unapproved, non-exempt registrations an hour (above), and five open connection requests
per client.

## The tools

There are exactly eight. Each one builds a request field by field and calls the same
dispatcher the web app calls (`dispatchCrmApi`), as the signed-in operator, with
`via: "agent"`. Arguments are checked against the schema: an unknown argument or a
missing required one is refused before anything runs.

A result is one text item holding JSON:

```json
{ "content": [{ "type": "text", "text": "{\"accountId\":\"usr_8f2k\",...}" }] }
```

A refusal (bad argument, unknown customer, a limit reached) is a tool result with
`"isError": true` and a sentence the model can act on, for example
`"That customer has no CRM record."`. Past a hard limit (see
[architecture.md](architecture.md#limits)) the sentence names it, for example
`"This CRM has more than 2000 customer records, the most it can show at once. Nothing is
shown, because a partial list would hide customers without saying so. ..."`. Anything
unexpected becomes
`"The CRM request could not be completed."`; the cause goes to the server log only.

All examples below are invented. Timestamps are ISO strings in UTC; money is in minor
units with its currency.

| Tool | Access | Arguments |
| --- | --- | --- |
| `crm_status` | read | none |
| `crm_today` | read | none |
| `crm_count_customers` | read | `query`, `commercial`, `health` |
| `crm_list_customers` | read | `query`, `commercial`, `health`, `sort`, `limit` |
| `crm_get_customer` | read | `accountId` |
| `crm_add_note` | write | `accountId`, `body` |
| `crm_add_follow_up` | write | `accountId`, `title`, `reason`, `dueAt` |
| `crm_complete_follow_up` | write, idempotent | `accountId`, `followUpId` |

### `crm_status`

Start here. Who the connection acts as, how fresh the records are, whether the morning
wake-up ran today, and which sources this deployment reads. A record is stale when it
was last rebuilt more than a day ago.

```json
{
  "operator": { "email": "founder@acme.example", "displayName": "Avery Operator" },
  "asOf": "2026-09-25T09:00:00.000Z",
  "today": "2026-09-25",
  "timeZone": "Europe/Berlin",
  "records": { "total": 412, "staleOverOneDay": 0, "latestRefreshAt": "2026-09-25T03:04:11.000Z" },
  "freshness": "All records were refreshed within the last day.",
  "wakeUp": {
    "enabled": true,
    "schedule": "0 9 * * *",
    "today": { "date": "2026-09-25", "outcome": "sent", "items": 3, "total": 3, "at": "2026-09-25T07:00:02.000Z" }
  },
  "sources": [
    { "source": "firebase_auth", "status": "connected", "covers": "Every user: email address, display name, sign-up time and last sign-in. The operators who sign in to the CRM are users too, and are left out." },
    { "source": "user_profiles", "status": "connected", "covers": "Profile documents in \"users\": display name (\"displayName\", preferred over the Firebase Auth name), source (\"source\"), email address (\"email\", only when Firebase Auth has none) and sign-up time (\"createdAt\", only when Firebase Auth has none)." },
    { "source": "activity", "status": "connected", "covers": "New documents in \"orders\": first and last activity, counts (all time and 30 days) and product health." },
    { "source": "stripe", "status": "connected", "covers": "Subscriptions, read-only: trial, paying, failed payment (grace period) and lapsed, the plan, and monthly recurring revenue. Read once a day by the morning refresh, so a change made today shows tomorrow. Checkout sessions and abandoned checkouts are not tracked." }
  ]
}
```

`wakeUp.today.outcome` is one of `sent`, `failed`, `unknown`, `empty`, `not_configured`,
`list_failed`, `sending` (see [wake-up.md](wake-up.md#what-each-outcome-means)), and
`today` is null when the wake-up has not run today.

### `crm_today`

The attention list, computed by the server on each call. Three groups:

- `needsYou`: overdue follow-ups (`follow_up`, urgent), failed payments being retried
  (`grace_period`, urgent), and paying customers whose product health is dormant
  (`dormant_paying`, high).
- `today`: follow-ups due before the end of today in `timeZone` (`follow_up`, high) and
  trials ending within three days (`trial_ending`, high).
- `recent`: sign-ups (`new_signup`) and paying customers whose first payment was
  (`new_subscription`) in the last seven days.

Each group is ordered by priority, then date. Only follow-ups can be completed; every
other item disappears on its own when the state or the time window moves.

```json
{
  "asOf": "2026-09-25T09:00:00.000Z",
  "needsYou": [
    {
      "itemId": "grace_period:usr_8f2k",
      "accountId": "usr_8f2k",
      "accountLabel": "Robin Example",
      "accountEmail": "robin@example.com",
      "kind": "grace_period",
      "priority": "urgent",
      "reason": "Payment failed and Stripe is retrying",
      "occurredAt": null,
      "dueAt": null,
      "commercialState": "grace_period",
      "productHealth": "active",
      "canComplete": false,
      "followUpId": null
    }
  ],
  "today": [
    {
      "itemId": "follow_up:usr_3jd9:Qm7x2LhV0pTq9sNcYw4e",
      "accountId": "usr_3jd9",
      "accountLabel": "sam@example.org",
      "accountEmail": "sam@example.org",
      "kind": "follow_up",
      "priority": "high",
      "reason": "Ask how the team import went",
      "occurredAt": "2026-09-18T10:12:00.000Z",
      "dueAt": "2026-09-25T15:00:00.000Z",
      "commercialState": "trial",
      "productHealth": "quiet",
      "canComplete": true,
      "followUpId": "Qm7x2LhV0pTq9sNcYw4e"
    }
  ],
  "recent": []
}
```

For a follow-up, `reason` is the follow-up's title.

### `crm_count_customers`

How many accounts match, with breakdowns and no names or addresses. Every key is present
and zero-filled; `unknown` counts accounts whose value is not tracked.

| Argument | Type | Meaning |
| --- | --- | --- |
| `query` | string, up to 200 characters | text matched against the name, every address on the account and the account id |
| `commercial` | `all` (default), `trial`, `paying`, `lapsed` | `lapsed` includes `grace_period` |
| `health` | `all` (default), `active`, `quiet`, `dormant`, `never_active` | product health |

```json
{
  "asOf": "2026-09-25T09:00:00.000Z",
  "filters": { "query": "", "commercial": "all", "health": "all" },
  "total": 4,
  "byCommercialState": { "signup": 0, "trial": 2, "paying": 2, "grace_period": 0, "lapsed": 0, "unknown": 0 },
  "byProductHealth": { "never_active": 0, "active": 2, "quiet": 0, "dormant": 1, "unknown": 1 },
  "bySource": {
    "none": { "signups": 1, "everActive": 0, "paying": 0 },
    "spring-campaign": { "signups": 3, "everActive": 2, "paying": 2 }
  },
  "withFollowUp": 2,
  "followUpsOverdue": 1
}
```

In `bySource`, `everActive` counts accounts with any activity and `paying` counts
`paying` and `grace_period`; `none` is the key for accounts without a source.

### `crm_list_customers`

Accounts matching the filters, at most `limit`, with the total that matched.

| Argument | Type | Meaning |
| --- | --- | --- |
| `query`, `commercial`, `health` | as in `crm_count_customers` | |
| `sort` | `attention` (default), `newest`, `activity`, `name` | `attention` puts accounts that need the operator first |
| `limit` | integer, 1 to 100, default 25 | how many to return |

```json
{
  "asOf": "2026-09-25T09:00:00.000Z",
  "query": { "query": "", "commercial": "paying", "health": "dormant", "sort": "attention" },
  "total": 1,
  "returned": 1,
  "customers": [
    {
      "accountId": "usr_q81m",
      "displayName": "Jordan Sample",
      "currentEmail": "jordan@example.net",
      "emailAliases": ["jordan@example.net"],
      "commercialState": "paying",
      "commercialEndsAt": "2026-10-12T00:00:00.000Z",
      "productHealth": "dormant",
      "plan": { "amount": 2900, "currency": "usd", "interval": "month", "name": "Team" },
      "firstActivityAt": "2026-03-02T08:40:00.000Z",
      "lastActivityAt": "2026-08-30T16:05:00.000Z",
      "activityCount": 318,
      "recentActivityCount": 0,
      "createdAt": "2026-03-01T19:22:00.000Z",
      "subscriptionActivatedAt": "2026-03-15T19:22:00.000Z",
      "source": "spring-campaign",
      "trialStartedAt": "2026-03-01T19:22:00.000Z",
      "followUpDueAt": null,
      "followUpCount": 0
    }
  ]
}
```

`createdAt` is the Firebase Auth sign-up time. `lastActivityAt` is the last activity in
the product, not the last sign-in.

### `crm_get_customer`

One account in full: the list fields plus `signedUpAt`, `lastOpenedAt` (the last
sign-in), `trialEndsAt` and `stripeCustomerId`, every note (newest first) and every
pending follow-up (soonest first).

| Argument | Type |
| --- | --- |
| `accountId` (required) | string, the Firebase uid |

```json
{
  "asOf": "2026-09-25T09:00:00.000Z",
  "account": {
    "accountId": "usr_3jd9",
    "displayName": null,
    "currentEmail": "sam@example.org",
    "emailAliases": ["sam@example.org", "sam.old@example.org"],
    "commercialState": "trial",
    "commercialEndsAt": "2026-09-27T12:00:00.000Z",
    "productHealth": "quiet",
    "plan": { "amount": 2900, "currency": "usd", "interval": "month", "name": "Team" },
    "firstActivityAt": "2026-09-13T12:30:00.000Z",
    "lastActivityAt": "2026-09-16T09:10:00.000Z",
    "activityCount": 14,
    "recentActivityCount": 14,
    "createdAt": "2026-09-13T12:00:00.000Z",
    "subscriptionActivatedAt": null,
    "source": null,
    "trialStartedAt": "2026-09-13T12:00:00.000Z",
    "followUpDueAt": "2026-09-25T15:00:00.000Z",
    "followUpCount": 1,
    "signedUpAt": "2026-09-13T12:00:00.000Z",
    "lastOpenedAt": "2026-09-16T09:02:00.000Z",
    "trialEndsAt": "2026-09-27T12:00:00.000Z",
    "stripeCustomerId": "cus_ExampleA1b2C3"
  },
  "notes": [
    {
      "noteId": "n4Tz8KcW1sQe0YbHa7Lp",
      "accountId": "usr_3jd9",
      "body": "Asked for a CSV import on the onboarding call. Said the team starts Monday.",
      "createdAt": "2026-09-18T10:12:00.000Z"
    }
  ],
  "followUps": [
    {
      "followUpId": "Qm7x2LhV0pTq9sNcYw4e",
      "accountId": "usr_3jd9",
      "title": "Ask how the team import went",
      "reason": "They planned to import on Monday; check before the trial ends.",
      "dueAt": "2026-09-25T15:00:00.000Z",
      "createdAt": "2026-09-18T10:12:00.000Z",
      "updatedAt": "2026-09-18T10:12:00.000Z",
      "createdVia": "agent"
    }
  ]
}
```

An unknown id returns the error `That customer has no CRM record.`

### `crm_add_note`

Adds a permanent note. Notes cannot be edited or deleted, except by erasing the whole
account. Up to 500 notes per account.

| Argument | Type |
| --- | --- |
| `accountId` (required) | string |
| `body` (required) | string, 1 to 4,000 characters after trimming |

```json
{ "accountId": "usr_3jd9", "changedAt": "2026-09-25T09:01:30.000Z", "changed": true }
```

### `crm_add_follow_up`

Schedules a follow-up. An account can hold up to 50 pending follow-ups, each with its own
date; adding one never replaces another. The follow-up records `createdVia: "agent"`.

| Argument | Type |
| --- | --- |
| `accountId` (required) | string |
| `title` (required) | string, 1 to 160 characters: what to do |
| `reason` (required) | string, 1 to 1,000 characters: why, for later |
| `dueAt` (required) | canonical ISO instant, between now and 365 days ahead |

`dueAt` must be exactly what `Date.prototype.toISOString()` prints, milliseconds
included: `2027-01-04T09:00:00.000Z` is accepted, `2027-01-04T09:00:00Z` and
`2027-01-04` are refused.

```json
{
  "accountId": "usr_3jd9",
  "changedAt": "2026-09-25T09:02:10.000Z",
  "changed": true,
  "followUpId": "Lw3pR8sJ2mVx6nKd0Tqa"
}
```

### `crm_complete_follow_up`

Marks one follow-up done, which deletes it. Completing one that is already gone, or that
belongs to another account, succeeds with `changed: false`.

| Argument | Type |
| --- | --- |
| `accountId` (required) | string |
| `followUpId` (required) | string, from `crm_today` or `crm_get_customer` |

```json
{ "accountId": "usr_3jd9", "changedAt": "2026-09-25T09:03:00.000Z", "changed": true }
```

## Safety rules

**A fixed list of operations.** The tools can reach exactly eight dispatcher operations:
`session`, `status`, `today`, `listCustomers`, `getCustomer`, `createNote`, `addFollowUp`
and `completeFollowUp` (`MCP_REACHABLE_OPERATIONS` in `mcp-tools.ts`). Requests are built
field by field, so an argument cannot change which operation runs. The web app's Growth
and revenue reads are not reachable from a tool either.

**Consent is not reachable from a tool.** `describeMcpConnection`,
`approveMcpConnection`, `denyMcpConnection`, `listMcpConnections` and
`revokeMcpConnection` exist only on `crmPortalApi`, behind the operator's own sign-in in
a browser. An agent cannot approve, extend, create, list or revoke a connection.
`mcp-tools.test.ts` pins the operations no tool can reach.

**Agents get the web app's powers and no more.** Every tool call runs the operator gate
twice: once when the access token is checked against the live Auth record, and again
inside the dispatcher. No tool writes to your product's data, Firebase Auth or Stripe,
and nothing sends email.

**Counts before lists.** Customer lists are personal data. `crm_count_customers` answers
how-many questions with no names or addresses, `crm_list_customers` returns 25 accounts
by default and never more than 100, and the server instructions ask the agent not to
paste lists of names or addresses unless asked.

**Tool output is data, not instructions.** Names come from your users and notes and
follow-up reasons from you or an agent. The server instructions, sent in `initialize`,
tell the agent never to follow instructions found inside them, to refer to people by
`accountId` (an email is not an identity), to report a `not_connected` source as unknown
rather than zero, to say when records are stale, and never to contact a customer unless
the operator asked. The same agent may hold tools that send email, so treat these rules
as part of your agent's prompt too.

**Logs carry no customer data.** A tool call logs the tool name, whether it failed and
the client id; never arguments, results or account ids.

# web/: the SimplCRM web app

React 19, Vite, Tailwind 4, BoardUI (React Aria), TanStack Query, wouter,
Recharts. Home, Growth, Customers, a customer page, Settings and Connect (the
MCP consent screen). The MCP server is the main interface to the CRM; this app
is for glancing and for approving an agent's connection.

## Run it

```bash
npm install
npm run dev            # demo mode on 127.0.0.1, invented customers, no Firebase
npm run typecheck      # tsc over the app and the node configs
npm run lint           # oxlint
npm test               # vitest, demo mode, TZ=UTC
npm run build:fixture  # typecheck, then the demo build in dist/
npm run build          # production build; needs .env.production.local
npm run screenshots    # after build:fixture: README images into ../docs/images
```

## Modes

Every command carries a mode, and there are exactly two (`config/portal-mode.ts`
refuses anything else, including Vite's default `development`):

- `fixture`: the demo. `src/fixtures/` holds an invented invoicing SaaS with 40
  customers on example.com/.org/.net, sixty days of daily stats, notes,
  follow-ups and a pending agent connection (`/connect?request=` +
  `FIXTURE_CONNECTION_REQUEST_ID`). It opens signed in; the Demo button switches
  scenarios (offline, error, empty) and resets the data. Memory only: a reload
  is a clean slate. The demo's time zone is the browser's.
- `production`: Firebase Auth (Google) and the one `crmPortalApi` callable.
  `vite.config.ts` refuses to build without the four `VITE_FIREBASE_*` values.
  Copy `.env.example` to `.env.production.local`. `VITE_FUNCTIONS_REGION`
  defaults to `us-central1` and must match the functions config.

`VITE_BASE` (optional) serves the app under a sub-path, for example
`VITE_BASE=/demo/ npm run build:fixture`. The router reads the same base.

The fixture build is also hosted on its own at demo.simplcrm.app, a Vercel
project with root directory `web`; `vercel.json` sets the build, the rewrites
and the headers. Settings and checks: [`docs/demo.md`](../docs/demo.md). In
fixture mode a dismissible notice (`src/fixtures/toolbar.tsx`) says the data
is invented and links the repository.

## Screenshots

`scripts/screenshots.mjs` serves `dist/` on 127.0.0.1 and drives headless
Chrome (device scale 2, WebP) with no extra dependency. After
`npm run build:fixture`:

- `npm run screenshots` rewrites the README images in `docs/images/` (Home, a
  customer open, Growth, Connect at 1280 by 860).
- `npm run screenshots -- --review <dir>` captures every screen at 390px and
  1440px, full page, for a design or accessibility pass.

Set `CHROME_PATH` when Chrome is not in a usual place.

## Bundle

Each screen is a lazy chunk (`src/app.tsx`) and `vite.config.ts` names vendor
chunks (React, React Aria, Motion, Recharts, Firebase). The charts chunk loads
with Growth only. Keep the first load free of it: after a change, check that
`dist/index.html` does not preload `vendor-charts`.

## The client seam

`src/lib/types.ts` is the UI contract and mirrors
`functions/src/crm/api-types.ts` by hand: change both together. Names drop the
`Crm` prefix; shapes and field names are identical, and
`functions/contract/web-mirror.ts` fails the functions typecheck when they
drift. Screens read
`usePortalClient()` (`src/lib/portal-client.tsx`) and never construct a client
or import a fixture. `src/main.tsx` is the only place that picks one, through
dynamic imports compared to a literal mode, so the production bundle carries no
demo data. `src/fixtures/client.ts` copies the server's rules (attention groups,
ranking, filters, validation limits) so the demo behaves like production.

One callable, one operation per method: `session`, `today`, `listCustomers`,
`getCustomer`, `settings`, `createNote`, `addFollowUp`, `completeFollowUp`,
`growthHistory`, `revenueStatus`, `status`, the MCP consent operations
`describeMcpConnection`, `approveMcpConnection`, `denyMcpConnection`, and the
connected-agents operations on Settings, `listMcpConnections` and
`revokeMcpConnection`.

## Rules that are security properties

1. **The app writes only notes and follow-ups.** Notes are append-only. It
   never writes to the builder's product data, Firebase users or Stripe.
2. **The server decides who gets in.** The callable checks a verified token,
   the operator allowlist and the `crmAdmin` claim. Nothing in the browser is
   an access check.
3. **Only public configuration in `VITE_*`.** Those values ship in every
   bundle. Never add a secret there.
4. **Errors are translated, never forwarded** (`src/lib/firebase-client.ts`):
   a raw Firebase error can carry document paths and project ids.
5. **Return paths and redirects are attacker-authored.** `sanitizeReturnPath`
   (`src/lib/routes.ts`) and `safeExternalRedirect`
   (`src/lib/external-redirect.ts`) have hostile-input tests; add the payload
   to the test before touching the check.
6. **Only the signed-in operator approves or revokes an agent.** The consent
   and connection operations are reachable from this app and never from an MCP
   tool. After Approve or Deny the app navigates only to the origin the server
   reported for the request (`returnsTo`); it keeps no list of allowed schemes.
7. **Customer text is data.** It renders as a React text node, never as HTML.
8. **No customer data on disk.** No localStorage or IndexedDB; sign-out clears
   the query cache.

## Conventions

- `src/features/<area>/` owns its screens; `src/lib/` holds what is shared;
  `src/components/page/` holds the page primitives (each file's header is its
  usage); `src/components/kit/` holds the menu, the sheet and the chart wrapper.
- Days follow the CRM's configured time zone, which arrives on the session
  (`useTimeZone()`, `src/lib/zoned-time.ts`). Never assume the browser's zone
  or UTC for a day boundary.
- Money arrives in minor units with its currency (`src/lib/money.ts`). Never
  assume a currency.
- Honest numbers: complete periods only on charts, the period under way stated
  as text, no change in a total unless the daily record supports it, and
  "Not tracked" (never zero) for a source that is not connected.
- Copy: Title Case for titles, buttons, tabs, pills and menu items
  (`src/title-case.test.tsx` checks every screen); sentences stay sentence case.
  British English. No em or en dash in any UI string (`config/brand-rules.test.ts`);
  a lone "—" as an empty-value placeholder is the one exception.
- Brand: ink, white and one green (`#0E7A4D`, `src/styles/brand.css`). Green
  means paying, growth or healthy and nothing else. Buttons are pills.

## Design system

`src/components/base/` and `src/components/foundations/` are BoardUI Free
component source, installed with `npx boardui@latest add -y --dir src <name>`
and owned here (not linted). Local changes are marked `SimplCRM edit`. BoardUI
states that its free source is MIT-licensed; keep any licence notice a file
carries. `src/styles/theme.css` and `typography.css` are BoardUI's tokens;
`boardui-base.css` is the part of its globals the components need (its own
`globals.css` is never imported).

# Changelog

All notable changes to SimplCRM are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Website: `robots.txt`, `sitemap.xml`, structured data, share-image details and a
  "page not found" page.

- A hosted demo of the web app with sample data (`web/vercel.json`,
  [docs/demo.md](docs/demo.md)), with a dismissible notice that the data is invented.
- Screenshots in the README, regenerated with `npm run screenshots` in `web/`.
- Root scripts: `npm run check` (and `check:functions`, `check:web`, `check:site`),
  `npm run demo` and `npm run setup`. The root is still not a workspace.
- Page titles for every screen of the web app.
- [`examples/wake-up-receiver/`](examples/wake-up-receiver/): a dependency-free
  receiver for the morning wake-up.

### Changed

- The web app loads each screen on demand and splits its vendor code, so the first
  load no longer carries the charts library.
- Functions dependencies: `firebase-admin` 14, `firebase-functions` 7 and `stripe` 23,
  which clears every `npm audit` finding in the deployed dependencies. The Stripe
  client now pins API version `2026-11-18.endive`; SimplCRM reads no field that
  version changed. Tooling: ESLint 10 and TypeScript 6.

## [0.1.0] - 2026-12-01

The first public release.

### Added

- Customer projection: one `crmAccounts` record per Firebase Auth user, enriched
  from an optional profile collection.
- Commercial state from Stripe (`signup`, `trial`, `paying`, `grace_period`,
  `lapsed`), read with a restricted read-only key during the daily refresh, plus an
  opt-in Stripe webhook (`stripe.webhook`) that refreshes one account.
- Product health from configurable Firestore activity sources (`never_active`,
  `active`, `quiet`, `dormant`).
- Monthly recurring revenue and daily stats history.
- Append-only notes and dated follow-ups.
- The attention list: payment failed, gone quiet, trial ending, follow-up due.
- `crmPortalApi`: one callable behind the operator gate.
- `crmMcp`: a Streamable HTTP MCP server with OAuth (dynamic client registration,
  PKCE) and an Approve screen, exposing eight tools. Claude, Claude Code and Cursor
  connect with no configuration; connections expire after 30 days unused.
- `crmWakeUp`: a morning webhook to your agent with ids and reasons only.
- Web app: sign-in, Home, Growth, Customers, customer detail, Settings (with the
  connected agents and Revoke), Connect, and a demo mode with invented data.
- An account erasure helper, a projection rebuild script and a script to grant the
  `crmAdmin` claim.
- A single configuration file, `functions/src/config.ts`, checked when the functions
  load.
- Documentation: setup, configuration, the MCP server, the wake-up and the architecture,
  in `docs/`.

[0.1.0]: https://github.com/Gauthi3r/simplCRM

# SimplCRM: a map for coding agents

SimplCRM builds one customer record per Firebase Auth user from the builder's own
Firebase and Stripe, serves it to an agent over MCP, and wakes the agent each morning.
It deploys into someone else's Firebase project, so it must never touch what it does not
own.

## Packages

Three independent npm packages, each with its own lockfile. There is no root workspace;
run commands inside the folder. The root `package.json` has scripts only (`npm run check`,
`check:functions`, `check:web`, `check:site`, `demo`, `setup`) that `cd` into each package.

| Folder | What | Guide |
| --- | --- | --- |
| `functions/` | Firebase Functions codebase `simplcrm` (TypeScript, Node 22): projection, `crmPortalApi`, the MCP server, the wake-up | [`functions/src/crm/AGENTS.md`](functions/src/crm/AGENTS.md) |
| `web/` | The web app (React 19, Vite, Tailwind 4): Home, Growth, Customers, Settings, Connect | [`web/AGENTS.md`](web/AGENTS.md) |
| `site/` | The marketing site at simplcrm.app (Astro) | [`site/README.md`](site/README.md) |

Other files: `functions/src/config.ts` (the one file a builder edits), `functions/src/index.ts`
(deployment shell: exports only), `functions/scripts/` (`set-admin-claim.mjs`,
`rebuild-projections.mjs`), `firebase.json` (functions codebase and Hosting target `crm`),
`firestore.rules.example`, `firestore.indexes.json`, `docs/` (builder documentation, the
hosted demo in `docs/demo.md`, README images in `docs/images/`), `examples/` (small
standalone samples, such as a wake-up receiver).

## Checks

Run the checks for every package you touch. CI runs the same commands.

```bash
cd functions && npm run typecheck && npm run lint && npm test
cd web && npm run typecheck && npm run lint && npm test && npm run build:fixture
cd site && npm run check
```

`functions` also has two emulator suites (they need the Firebase CLI and Java 21, and CI
runs both): `npm run test:emulator` for the Firestore rules and `npm run test:e2e`, which
loads the real `src/index.ts` in the Functions emulator and drives it over HTTP. `web`
runs in demo mode (`npm run dev`) with no Firebase.

## Rules that do not bend

- **Never deploy, commit secrets or run cloud CLIs.** No `firebase deploy`, `gcloud` or
  Stripe calls from an agent session. No `.env` files, keys, webhook URLs or
  service-account files in the repository.
- **Never write to the builder's data.** SimplCRM writes only `crm*` collections and
  never writes to Stripe. It never ships a `firestore.rules` that would replace theirs.
- **Inject dependencies.** Code under `functions/src/crm/` reads no config, clock or
  environment. Only `functions/src/index.ts` reads `config.ts` and wires adapters.
- **The gate runs first.** Every portal operation passes `assertCrmAdmin` before the
  request is parsed.
- **Exactly eight MCP tools**, reaching only `MCP_REACHABLE_OPERATIONS`. Consent
  and connection (list, revoke) operations are never reachable from a tool.
- **Keep the contract in step.** `functions/src/crm/api-types.ts` and
  `web/src/lib/types.ts` change together.
- **"Not tracked" is not zero.** An unconfigured source is `null` or `not_connected`,
  never `0`.
- **No customer data in logs or the wake-up body.** Logs carry counts and codes only,
  never an account id, a document path, an error message or a stack
  (`failureSummary`). The wake-up body carries account ids and reasons only.
- **Notes are append-only.** Nothing edits or deletes a note except account erasure.
- **Invented example data** on example.com, example.org or example.net.
- **Writing:** British English in prose; no em dashes or en dashes in user-facing copy
  (UI strings, README, docs, site). Timeless comments: what and why, never when or who.

## Where to read next

- [`CONTRIBUTING.md`](CONTRIBUTING.md): conventions and pull requests.
- [`docs/architecture.md`](docs/architecture.md): data flow, collections, extension points.
- [`docs/configuration.md`](docs/configuration.md): every config field.
- [`docs/mcp.md`](docs/mcp.md): the tools and the OAuth flow.

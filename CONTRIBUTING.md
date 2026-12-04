# Contributing to SimplCRM

Thanks for helping. Bug reports, fixes, docs and ideas are all welcome. For anything
bigger than a small fix, open an issue first so we can agree on the shape before you
write code.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Security issues
go through [SECURITY.md](SECURITY.md), not public issues.

## The packages

The repository holds three independent npm packages. Each has its own
`package.json` and lockfile; there is no workspace at the root. The root
`package.json` only holds scripts that run inside each package (see below).

| Folder       | What it is                                                     | Node   |
| ------------ | -------------------------------------------------------------- | ------ |
| `functions/` | Firebase Functions codebase `simplcrm` (TypeScript)            | 22.23.4+ |
| `web/`       | The web app: React 19, Vite, Tailwind 4                        | 22.23.4+ |
| `site/`      | The marketing site at simplcrm.app (Astro, static)             | 22.23.4+ |

The root `.nvmrc` names the Node version CI uses; run `nvm use` (or your version
manager's equivalent) in the repository root. Some dependencies refuse older versions
of Node 22.

## Set up

Developing and testing needs Node and npm only. Two more tools come in when you go
further:

- **The Firebase CLI** (`npm install -g firebase-tools`) and **Java 21 or later** for
  the two emulator suites (`npm run test:emulator` and `npm run test:e2e` start the
  emulators through it), and for deploying to a project of your own.
- **The Google Cloud CLI** (`gcloud`) only to create Application Default Credentials
  (`gcloud auth application-default login`), which the two admin scripts in
  `functions/scripts/` use to reach a real project.

```bash
git clone https://github.com/Gauthi3r/simplCRM.git
cd simplCRM
nvm use
```

### From the repository root

The root `package.json` has no dependencies and is not a workspace. Its scripts `cd`
into each package and run that package's own commands, so `npm ci` inside a package
and CI work exactly as before.

| Command | What it does |
| --- | --- |
| `npm run setup` | `npm ci` in `functions/`, `web/` and `site/` |
| `npm run demo` | the web app in demo mode on 127.0.0.1, invented data, no Firebase |
| `npm run check` | every check CI runs, for all three packages |
| `npm run check:functions`, `check:web`, `check:site` | the checks for one package |

Never run `npm install` at the root: there is nothing to install there.

### functions

```bash
cd functions
npm install
npm run typecheck
npm run lint
npm test          # builds, then runs the unit tests
```

Unit tests need no Firebase project, no network and no secrets: domain modules take
their config, clock and stores as arguments, and the tests pass fakes.

Two more suites run on the Firebase Emulator Suite, in `demo-` projects that need no
sign-in and never reach Google Cloud. Both skip themselves inside `npm test`.

```bash
npm run test:emulator   # Firestore rules: no client can read or write a crm* collection
npm run test:e2e        # the deployed functions, end to end, over real HTTP
```

`npm run test:e2e` starts the Auth, Firestore and Functions emulators in the project
`demo-simplcrm-e2e` and loads the real `src/index.ts`, triggers and all. Inside that
project only, the functions use the test configuration in `src/emulator-config.ts`
instead of `src/config.ts`, so the suite runs on a fresh clone with the example values;
Stripe and the wake-up stay off, so nothing leaves your machine. The suite (`src/e2e/`)
checks that:

- signing up builds a `crmAccounts` record, a profile write and an activity document
  update it, and deleting the Auth user erases the record, notes and follow-ups;
- `crmPortalApi` refuses a signed-out caller and every kind of non-operator, and serves
  a verified operator with the `crmAdmin` claim;
- an agent using the official MCP SDK client discovers the server, registers, is
  approved through the web app's consent step, lists exactly the eight tools, calls
  them, and is cut off when the connection is revoked. It reaches `crmMcp` through the
  `firebase.json` rewrites, applied by a small stand-in for Hosting in
  `src/e2e/harness.ts`;
- every function the configuration calls for loads, and the daily refresh runs.

A good result ends with `fail 0`. If the emulators cannot start, check
`java -version` (21 or later) and that ports 4400, 5001, 5055, 8080 and 9099 are free.

See [`functions/src/crm/AGENTS.md`](functions/src/crm/AGENTS.md) for the module map and
the rules the backend design depends on.

### web

```bash
cd web
npm install
npm run dev       # demo mode with invented data, no Firebase needed
npm run typecheck
npm run lint
npm test
npm run build:fixture
npm run screenshots   # after build:fixture: regenerate docs/images
```

The hosted demo and its Vercel settings are described in [docs/demo.md](docs/demo.md).

### site

```bash
cd site
npm install
npm run dev       # http://127.0.0.1:4331
npm run check     # typecheck, build, then the checks on the built page
```

See [site/README.md](site/README.md) for what the site's checks enforce, and
[`web/AGENTS.md`](web/AGENTS.md) for the web app's modes and rules.

## Before you open a pull request

Run the checks for every package you touched (`npm run check` from the root runs
them all). CI runs the same commands (`.github/workflows/ci.yml`) on every pull
request and on pushes to `main`:

- `functions`: `npm run typecheck`, `npm run lint`, `npm test`, and in a job of its own
  `npm run test:emulator` and `npm run test:e2e`
- `web`: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build:fixture`
- `site`: `npm run check`

## Conventions

- **Inject dependencies.** Domain code under `functions/src/crm/` receives its config,
  clock, Firestore access and Stripe client as arguments. Only `functions/src/index.ts`
  wires real services together, and it stays a thin shell of exports.
- **Configuration lives in `functions/src/config.ts`.** A new setting gets a typed field,
  a doc comment and a safe default there, and a line in
  [docs/configuration.md](docs/configuration.md).
- **Do not commit your own configuration values.** In your fork, `config.ts` holds your
  operator addresses, origin and collections, and that is intended: the file is
  compiled into the deploy, and changing who can read every customer record should
  take a commit. In a pull request to this repository, `config.ts` keeps the example
  values (`you@example.com`, `https://crm.example.com`). Before you commit, run
  `git diff functions/src/config.ts` and revert any line that is yours, or keep your
  values on a branch of their own that you never push here. There is deliberately no
  gitignored local override: TypeScript cannot type-check a file that may be absent,
  and a missing override would silently fall back to the example values.
- **Tests sit beside the code.** `foo.ts` is tested in `foo.test.ts` in the same folder.
  New behaviour comes with a test; a bug fix comes with a test that failed before it.
- **Keep the API contract in step.** `functions/src/crm/api-types.ts` is the contract for
  `crmPortalApi`, and `web/src/lib/types.ts` mirrors it. Change both together.
- **Agents get the web app's powers and no more.** An MCP tool must not do anything an
  operator cannot do in the web app, and no tool may grant, extend, list or revoke a
  connection.
- **No secrets in the repository.** No `.env` files, API keys, webhook URLs or
  service-account keys. Secrets are Firebase secrets, set with the Firebase CLI.
- **No customer data in logs.** Log counts and error codes only: never an account id,
  a name, an email, note text, payment details, a document path, an error message or a
  stack (a Firestore message can carry a path, and a path an account id). Use
  `failureSummary` in `functions/src/crm/text.ts` for an unexpected error. The wake-up
  payload carries account ids and reasons, never names, emails or note text.
- **Invented example data.** Fixtures and docs use example.com, example.org or
  example.net, and made-up names.
- **Small, focused modules and no dead code.** Remove what a change makes unused,
  including dependencies in `package.json`.
- **Timeless comments.** A comment says what the code does and why, not when or by whom
  it was changed. History belongs in commits and `CHANGELOG.md`.
- **Writing.** British English. No em dashes or en dashes in user-facing copy (UI
  strings, README, docs, site); use a comma, a period, or " - ".

## Commits and pull requests

- Keep each pull request to one change, with a short description of what and why.
- Add a line to `CHANGELOG.md` under an "Unreleased" heading if users or forkers will
  notice the change.
- The pull request template has the checklist reviewers will look for.

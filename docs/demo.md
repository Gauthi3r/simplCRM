# The hosted demo

The web app's fixture build is a complete static site: invented customers, no Firebase,
no network calls. It is hosted as its own Vercel project at
[demo.simplcrm.app](https://demo.simplcrm.app). Everything in it is sample data and
lives in memory, so a reload starts again from a clean slate.

## Vercel project settings

`web/vercel.json` holds the build, the single-page rewrites and the headers, so the
project needs only these settings:

| Setting | Value |
| --- | --- |
| Root Directory | `web` |
| Framework Preset | Vite (also set in `vercel.json`) |
| Install, Build and Output commands | leave on default; `vercel.json` sets `npm ci`, `npm run build:fixture` and `dist` |
| Node.js Version | 22.x (the app needs 22.23.4 or later) |
| Environment Variables | none. Never add `VITE_FIREBASE_*` here: this project only ever builds the demo |
| Domain | `demo.simplcrm.app` |

What `vercel.json` does:

- **Builds the demo**, never the production app: `npm run build:fixture` type-checks,
  then builds in fixture mode.
- **Rewrites every path to `index.html`** when no file matches, so deep links such as
  `/growth` or `/customers/nadia-haddad` load the app and the router takes over.
- **Sends security headers** on every response: a strict Content Security Policy (the
  demo loads only its own scripts, styles and fonts and makes no network calls),
  `X-Frame-Options: DENY`, `nosniff`, a referrer policy, a permissions policy and
  `X-Robots-Tag: noindex`, so the demo stays out of search results.
- **Caches `/assets/`** for a year. Those file names carry a content hash.

## Check it locally

```bash
cd web
npm run build:fixture
npx vite preview --mode fixture --host 127.0.0.1
```

Open `/growth` and `/customers` directly, not only through the nav; both should load
the screen. `vite preview` serves the same `dist/` folder Vercel does, though without
the headers in `vercel.json`.

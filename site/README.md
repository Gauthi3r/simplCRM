# SimplCRM website

The one-page site for SimplCRM at [simplcrm.app](https://simplcrm.app): the CRM that makes
your agents proactive. It builds one record per customer from a builder's Firebase and
Stripe, and wakes their agent each morning with who needs attention. It is a static
[Astro](https://astro.build) page: HTML, CSS and one page script. No framework runs in the
browser, no analytics, no font or script from another origin.

## Run it

Needs Node.js 22.12 or newer. From the repository root:

```bash
cd site
npm install
npm run dev       # http://127.0.0.1:4331, stop it with Ctrl+C
npm run build     # static files in dist/
npm run preview   # serves dist/ on http://127.0.0.1:4331
npm run check     # typecheck, build, then the checks in tests/
```

## What is where

- `src/pages/index.astro`: the whole page, including the meta, canonical and Open Graph tags.
- `src/components/App.astro`: the app's three screens, drawn in HTML.
- `src/components/Cust.astro`: the customer card the agent section draws in four states.
- `src/components/Mark.astro`: the SimplCRM mark.
- `src/styles/site.css`: all of the CSS. Colours and type are the custom properties at the top.
- `src/scripts/page.ts`: the app's screens and its live Home, the agent's tools, the scroll
  story, the nav and the entrances.
- `src/scripts/sky.ts`: the green cloud field behind the hero and the close.
- `src/data/demo.ts`: every name, address, price and example answer. All invented.
- `src/config.ts`: the site origin and every outbound link.
- `public/icons/`: the Firebase and Stripe logos (Iconify "logos" set).
- `brand/`: the HTML that `public/og.png`, `public/favicon.png` and
  `public/apple-touch-icon.png` were rendered from with headless Chrome.
- `tests/site.test.mjs`: checks on the built page (see below).

## The page

The page tells one story: this is the CRM that makes your agents proactive. The hero
shows the app; the scroll explains that everything in it is also there for an agent over
MCP, so the agent can act first. The parts come from the product's own interface (white
cards with a hairline border, black pills, one green), simplified so each picture says
one thing. Ink, white and one green. Inter for people, Geist Mono for what the machine says.

1. **Hero.** "The CRM that makes your agents proactive.", one sentence, Get it on GitHub,
   then the app itself drawn in HTML: Home, Growth and Customers behind three working
   pills. Home is live: sign-ups and subscriptions land in the list and the figures follow.
2. **What you see, your agent reads.** The eight MCP tools. Each shows the sentence that
   would trigger it, the call, and the answer drawn as the same piece of interface. The
   last four share one customer: read him, add a note, add a follow-up, complete it.
3. **So your agent comes to you first.** Three small pictures of the morning: SimplCRM
   wakes the agent at 09:00, the agent reads who needs you (`crm_today`), you hear about
   it first.
4. **It fills itself in.** Where the data comes from. One customer card stays put while
   three captions scroll past: Firebase fills in who she is, Stripe fills in what she
   pays, and she is one of many.
5. **Your data stays put.** Three pictures: where it runs (inside your Firebase project),
   what it may read and write, and the Approve step for an agent.
6. **The close.** Uncovered when the white page lifts: "Make your agents proactive.",
   three steps, Get it on GitHub, the name set large, the footer.

**The sky** (`src/scripts/sky.ts`). One dithered cloud field in the brand's greens, drawn
in WebGL and fixed behind the page. It shows wherever the page is green, which is the hero
and the close; the white sections are solid and cover it. A bank of white cloud is drawn
against the top edge of the first white section and the bottom edge of the last one, so
the white page grows out of the clouds and dissolves back into them. The sky also changes
as the page moves, from a fresh morning at the top to night at the end. Nothing is drawn
while only white sections are on screen. Without WebGL or JavaScript the green parts are
flat green and the white page keeps its rounded edges.

The nav is a bar whose logo and button fold into the pill as soon as the page moves; the
black tab slides to the section in view. On a phone the pill sits at the bottom.

Without JavaScript the page is still and readable: the app on its Home screen, the story's
card filled in, the second tool open. With reduced motion nothing moves, and the
questions and steps change at once.

## Keep it true

The page claims only what SimplCRM does: one record per customer built from Firebase Auth,
Firestore activity and Stripe; the states signup, trial, paying, payment failing (grace
period) and lapsed; active, quiet and dormant health; a morning wake-up call to the agent;
an MCP server with OAuth sign-in and an Approve screen; the eight tools named on the page;
`crm_today`'s attention list; notes that cannot be edited or deleted; follow-ups with a
date and a reason; a web app with Home, Growth and Customers; it runs inside your own
Firebase project.

When the product changes, change the page with it. Do not add pricing, named AI products,
integrations other than Firebase and Stripe, or numbers about users, speed or time saved.
The demo data is invented and the tools section is labeled "Example answers". The
interface is a simplified picture, not a screenshot.

`npm test` (after a build) fails the page if it finds:

- an em dash or en dash in the visible text;
- an email address outside example.com, example.org or example.net;
- an outbound link that is not in `src/config.ts`;
- a tool name that is not one of the eight real tools;
- pre-release wording ("coming soon", "waitlist" and the like);
- a request to another origin in the built HTML, CSS or JavaScript;
- anything shaped like a key in the sources or the build.

## Deploy

The site deploys to Vercel from this repository:

- Root directory: `site`
- Framework preset: Astro
- Build command: `npm run build`
- Output directory: `dist`
- Domain: `simplcrm.app`

Run `npm run check` before merging a change to the page.

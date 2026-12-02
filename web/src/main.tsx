/**
 * Browser entry, and the only place that decides which client the app runs
 * against.
 *
 * The two branches are **dynamic** imports on purpose, and the condition
 * compares `import.meta.env.MODE` to a literal rather than to the guard's
 * return value. Vite replaces that expression with a string at build time, so
 * the comparison folds and the losing branch, along with the whole module
 * behind it, never enters the bundle graph. Reading the mode through
 * `assertSupportedPortalMode()` instead looks tidier and defeats exactly that:
 * Rollup cannot fold through a function call, so both halves ship, and a
 * production bundle carries the fixture catalog. Keeping invented customers out
 * of production must not depend on an optimisation guessing right.
 *
 * The guard still runs, first and for its own sake: `vite.config.ts` has already
 * refused an unsupported mode and, for a production build, an unconfigured one,
 * and this is that check at runtime so a bundle that somehow shipped
 * misconfigured says so on screen instead of rendering nothing.
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@/index.css";

import { assertSupportedPortalMode } from "../config/portal-mode";
import { App } from "@/app";
import { createQueryClient } from "@/lib/query-client";

const rootElement = document.querySelector("#root");

if (!rootElement) {
  throw new Error("Missing #root element.");
}

const root = createRoot(rootElement);

/**
 * A readable failure rather than a blank page.
 *
 * Plain DOM and inline styling, because whatever went wrong may be the reason
 * the app cannot mount. Deliberately says nothing about which value is wrong:
 * this text renders in a browser, and the exact message belongs in the build
 * log and the release runbook.
 */
function renderStartupFailure(): void {
  root.render(
    <main
      style={{
        fontFamily: "system-ui, sans-serif",
        margin: "0 auto",
        maxWidth: "32rem",
        padding: "3rem 1.25rem",
      }}
    >
      <h1 style={{ fontSize: "1.125rem", margin: "0 0 0.5rem" }}>
        This web app is not configured
      </h1>
      <p style={{ color: "#4a4a4a", lineHeight: 1.5, margin: 0 }}>
        The build is missing its configuration, so it cannot reach customer
        records. Check the deployment before signing in.
      </p>
    </main>,
  );
}

async function startFixture(): Promise<void> {
  const [{ createFixturePortalClient }, { FixtureToolbar }] = await Promise.all([
    import("@/fixtures/client"),
    import("@/fixtures/toolbar"),
  ]);
  // The demo opens signed in, so a visitor lands on Home. Sign out from the
  // avatar menu to see the sign-in screen.
  const client = createFixturePortalClient(undefined, { signedIn: true });

  root.render(
    <StrictMode>
      <App
        client={client}
        queryClient={createQueryClient()}
        fixtureControls={client}
        fixtureToolbar={<FixtureToolbar />}
      />
    </StrictMode>,
  );
}

async function startProduction(): Promise<void> {
  const [{ createFirebasePorts }, { createFirebasePortalClient }] =
    await Promise.all([
      import("@/lib/firebase"),
      import("@/lib/firebase-client"),
    ]);

  const client = createFirebasePortalClient(
    createFirebasePorts({
      env: import.meta.env as unknown as Record<string, unknown>,
      appVersion: __APP_VERSION__,
      builtAt: __APP_BUILT_AT__,
    }),
  );

  root.render(
    <StrictMode>
      {/* No fixture controls, which is what production means. */}
      <App client={client} queryClient={createQueryClient()} />
    </StrictMode>,
  );
}

async function start(): Promise<void> {
  assertSupportedPortalMode(import.meta.env.MODE);

  // Compared to a literal, never to a variable: see the note at the top.
  await (import.meta.env.MODE === "fixture"
    ? startFixture()
    : startProduction());
}

void start().catch(() => {
  renderStartupFailure();
});

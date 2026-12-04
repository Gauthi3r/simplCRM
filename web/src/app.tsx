/**
 * Providers, authentication boundary and the route table.
 *
 * Provider order is PortalClient, QueryClient, Wouter location, then the auth
 * boundary, so a screen can never read a client that has not been installed,
 * and no route renders before the session is known.
 *
 * The three nav destinations in nav order (Home, Growth, Customers), then
 * Settings and Connect, which the avatar menu opens, then the system pages and
 * a catch-all. `/` and `/sign-in` redirect to Home. `/connect` is also the MCP
 * consent screen an agent's sign-in flow sends the operator to.
 *
 * The router is based at `import.meta.env.BASE_URL` (`VITE_BASE`), so the app
 * works when it is served under a sub-path such as `/demo/`.
 *
 * React Aria's `RouterProvider` sits inside wouter's `Router`, so a menu item
 * or link given an `href` navigates client-side instead of reloading.
 *
 * Each screen is its own chunk, loaded on first visit, so the first load
 * carries the shell and one screen rather than every screen and the charts
 * library. While a screen's chunk loads, the shell renders with a loading state
 * in place of the content, so the frame never jumps.
 */

import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { lazy, Suspense, type ReactNode } from "react";
import { RouterProvider } from "react-aria-components";
import { Redirect, Route, Router, Switch, useLocation } from "wouter";
import type { BaseLocationHook, BaseSearchHook } from "wouter";

import { AppShell } from "@/components/app-shell";
import { LoadingState } from "@/components/page";
import { AuthBoundary } from "@/features/auth/auth-boundary";
import { NotFoundPage } from "@/features/system/not-found-page";
import { OfflinePage } from "@/features/system/offline-page";
import { PortalClientProvider } from "@/lib/portal-client";
import { routes } from "@/lib/routes";
import type { FixtureControls, PortalClient } from "@/lib/types";
import { Toaster } from "@/components/base/toast/toast";

const HomePage = lazy(() =>
  import("@/features/home/home-page").then((m) => ({ default: m.HomePage })),
);
const GrowthPage = lazy(() =>
  import("@/features/growth/growth-page").then((m) => ({ default: m.GrowthPage })),
);
const CustomersPage = lazy(() =>
  import("@/features/customers/customers-page").then((m) => ({
    default: m.CustomersPage,
  })),
);
const SettingsPage = lazy(() =>
  import("@/features/settings/settings-page").then((m) => ({
    default: m.SettingsPage,
  })),
);
const ConnectPage = lazy(() =>
  import("@/features/connect/connect-page").then((m) => ({ default: m.ConnectPage })),
);

function ScreenLoading() {
  return (
    <AppShell>
      <LoadingState label="Loading" />
    </AppShell>
  );
}

function PortalRoutes() {
  return (
    <Suspense fallback={<ScreenLoading />}>
      <Switch>
        <Route path="/">
          <Redirect to={routes.home} replace />
        </Route>
        <Route path={routes.signIn}>
          <Redirect to={routes.home} replace />
        </Route>
        <Route path={routes.home} component={HomePage} />
        <Route path={routes.growth} component={GrowthPage} />
        <Route path={routes.customers} component={CustomersPage} />
        {/* Both customer routes render the same page: below 900px it is a list
            or a detail screen, at 900px and above it is one two-pane grid, so a
            direct customer link opens the same selected state either way. */}
        <Route path="/customers/:accountId" component={CustomersPage} />
        <Route path={routes.settings} component={SettingsPage} />
        <Route path={routes.connect} component={ConnectPage} />
        <Route path={routes.offline}>
          <OfflinePage />
        </Route>
        <Route>
          <AppShell>
            <NotFoundPage />
          </AppShell>
        </Route>
      </Switch>
    </Suspense>
  );
}

/** `/demo/` becomes `/demo`; the root becomes no base at all. */
const ROUTER_BASE = import.meta.env.BASE_URL.replace(/\/+$/, "");

/** React Aria links and menu items navigate through wouter. */
function AriaRouter({ children }: { children: ReactNode }) {
  const [, navigate] = useLocation();
  return <RouterProvider navigate={(path) => navigate(path)}>{children}</RouterProvider>;
}

export function App({
  client,
  queryClient,
  fixtureControls = null,
  fixtureToolbar = null,
  locationHook,
  searchHook,
}: {
  client: PortalClient;
  queryClient: QueryClient;
  /** Present only in a fixture build. Their absence is what production means. */
  fixtureControls?: FixtureControls | null;
  /**
   * The review toolbar element, supplied by the entry point rather than
   * imported by the shell. See the note in `lib/portal-client`.
   */
  fixtureToolbar?: ReactNode;
  locationHook?: BaseLocationHook;
  searchHook?: BaseSearchHook;
}) {
  return (
    <PortalClientProvider
      client={client}
      fixtureControls={fixtureControls}
      fixtureToolbar={fixtureToolbar}
    >
      <QueryClientProvider client={queryClient}>
        <Router base={ROUTER_BASE} hook={locationHook} searchHook={searchHook}>
          <AriaRouter>
            <AuthBoundary>
              <PortalRoutes />
            </AuthBoundary>
          </AriaRouter>
        </Router>
        {/* On a phone the stack sits above the floating nav, not under it. */}
        <Toaster className="max-md:bottom-[calc(env(safe-area-inset-bottom)+5.25rem)]" />
      </QueryClientProvider>
    </PortalClientProvider>
  );
}

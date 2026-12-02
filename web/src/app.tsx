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
 */

import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { RouterProvider } from "react-aria-components";
import { Redirect, Route, Router, Switch, useLocation } from "wouter";
import type { BaseLocationHook, BaseSearchHook } from "wouter";

import { AppShell } from "@/components/app-shell";
import { GrowthPage } from "@/features/growth/growth-page";
import { AuthBoundary } from "@/features/auth/auth-boundary";
import { ConnectPage } from "@/features/connect/connect-page";
import { CustomersPage } from "@/features/customers/customers-page";
import { SettingsPage } from "@/features/settings/settings-page";
import { NotFoundPage } from "@/features/system/not-found-page";
import { OfflinePage } from "@/features/system/offline-page";
import { HomePage } from "@/features/home/home-page";
import { PortalClientProvider } from "@/lib/portal-client";
import { routes } from "@/lib/routes";
import type { FixtureControls, PortalClient } from "@/lib/types";
import { Toaster } from "@/components/base/toast/toast";

function PortalRoutes() {
  return (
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

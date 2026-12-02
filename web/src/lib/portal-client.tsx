/**
 * The PortalClient boundary.
 *
 * Outside tests, only the entry point (`main.tsx`) constructs a client or
 * imports fixture records; features and the shell read this context. No lint
 * rule enforces that, so it holds by review, and it is what keeps swapping the
 * fixture client for the Firebase client a change to one provider, not to any
 * screen.
 *
 * Two review-only values ride alongside the client, and both are *values*
 * rather than flags on purpose:
 *
 * - `fixtureControls` is the one thing the production client provably cannot
 *   do, so its presence is what "this is the fixture build" means. Deriving
 *   `useFixtureMode()` from it removes the possibility of a boolean that
 *   disagrees with the client actually installed.
 * - `fixtureToolbar` is the rendered element, not a component to import. The
 *   shell used to `import { FixtureToolbar }` and render it behind a runtime
 *   check, which put the demo sheet's markup and copy in the production bundle
 *   — a static import cannot be dead code, however unreachable the branch is.
 *   Passing the element in means the module is reached only from the entry
 *   point's fixture branch, which folds away.
 */

import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from "react";

import type { FixtureControls, PortalClient } from "@/lib/types";

type PortalClientContextValue = {
  client: PortalClient;
  fixtureControls: FixtureControls | null;
  fixtureToolbar: ReactNode;
};

const PortalClientContext = createContext<PortalClientContextValue | null>(null);

export function PortalClientProvider({
  client,
  fixtureControls = null,
  fixtureToolbar = null,
  children,
}: {
  client: PortalClient;
  fixtureControls?: FixtureControls | null;
  fixtureToolbar?: ReactNode;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ client, fixtureControls, fixtureToolbar }),
    [client, fixtureControls, fixtureToolbar],
  );

  return (
    <PortalClientContext.Provider value={value}>
      {children}
    </PortalClientContext.Provider>
  );
}

function usePortalContext(): PortalClientContextValue {
  const value = useContext(PortalClientContext);

  if (!value) {
    throw new Error(
      "usePortalClient must be used inside a PortalClientProvider.",
    );
  }

  return value;
}

export function usePortalClient(): PortalClient {
  return usePortalContext().client;
}

export function useFixtureControls(): FixtureControls | null {
  return usePortalContext().fixtureControls;
}

/** The review toolbar to render, or null — which is every production build. */
export function useFixtureToolbar(): ReactNode {
  return usePortalContext().fixtureToolbar;
}

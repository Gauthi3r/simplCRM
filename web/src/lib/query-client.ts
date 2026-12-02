/**
 * Query keys and the shared QueryClient factory.
 *
 * Every mutation invalidates by these keys rather than editing component
 * state, which is what makes a change on Home appear on customer detail and
 * keeps the fixture client honest about what the Firebase client will do.
 */

import { QueryClient } from "@tanstack/react-query";

import type { CustomerQuery, PortalSession } from "@/lib/types";

/**
 * Seeded after sign-out. `queryClient.clear()` removes every cached payload
 * but does not re-notify a mounted observer, so the gate is told the answer
 * directly rather than left waiting for a refetch that nothing scheduled.
 */
export const SIGNED_OUT_SESSION: PortalSession = {
  signedIn: false,
  uid: null,
  email: null,
  displayName: null,
  timeZone: null,
};

export const portalKeys = {
  all: ["portal"] as const,
  session: ["portal", "session"] as const,
  today: ["portal", "today"] as const,
  customers: (query: CustomerQuery) => ["portal", "customers", query] as const,
  customersRoot: ["portal", "customers"] as const,
  customer: (accountId: string) => ["portal", "customer", accountId] as const,
  settings: ["portal", "settings"] as const,
  connection: (requestId: string) => ["portal", "connection", requestId] as const,
  connections: ["portal", "connections"] as const,
  status: ["portal", "status"] as const,
  growthHistory: ["portal", "growthHistory"] as const,
  revenueStatus: ["portal", "revenueStatus"] as const,
};

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Customer records are never cached to disk and never served stale
        // behind an offline screen, so a failed read must surface rather than
        // silently retry into a spinner.
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: 0,
        gcTime: 5 * 60 * 1000,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

/**
 * Today's query.
 *
 * Nothing on Today writes to it. The edits reachable from the detail panel
 * belong to a customer, so they live with the other customer mutations in
 * `features/customer/use-customer`, which invalidates this key after each one.
 * The activity rows are recalculated from current state on every request.
 */

import { useQuery } from "@tanstack/react-query";

import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import type { TodayView } from "@/lib/types";

export function useToday() {
  const client = usePortalClient();

  return useQuery<TodayView>({
    queryKey: portalKeys.today,
    queryFn: () => client.getToday(),
  });
}

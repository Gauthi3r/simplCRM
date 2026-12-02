/**
 * What runs by itself: today's morning wake-up, the projection's freshness
 * and which sources are connected. Data only. Re-read every minute, so Home
 * notices the wake-up landing without a reload.
 */

import { useQuery } from "@tanstack/react-query";

import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import type { StatusView } from "@/lib/types";

export const STATUS_REFRESH_MS = 60_000;

export function useStatus() {
  const client = usePortalClient();

  return useQuery<StatusView>({
    queryKey: portalKeys.status,
    queryFn: () => client.getStatus(),
    refetchInterval: STATUS_REFRESH_MS,
  });
}

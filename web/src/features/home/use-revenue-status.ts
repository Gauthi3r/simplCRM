/**
 * Monthly recurring revenue as the server stored it (`crmStats/revenue`),
 * for Home's and Growth's Paying Customers cards. Data
 * only. Re-read every minute: the webhook updates it within seconds of a
 * subscription change.
 */

import { useQuery } from "@tanstack/react-query";

import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import type { RevenueStatusView } from "@/lib/types";

export const REVENUE_REFRESH_MS = 60_000;

export function useRevenueStatus() {
  const client = usePortalClient();

  return useQuery<RevenueStatusView>({
    queryKey: portalKeys.revenueStatus,
    queryFn: () => client.getRevenueStatus(),
    refetchInterval: REVENUE_REFRESH_MS,
  });
}

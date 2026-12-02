/**
 * The daily counts the 04:30 projection job records (`crmDailyStats`),
 * oldest first. Data only. Growth draws the paying series from it once it
 * has two points; before that it is empty or one day long.
 */

import { useQuery } from "@tanstack/react-query";

import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import type { GrowthHistoryView } from "@/lib/types";

export function useGrowthHistory() {
  const client = usePortalClient();

  return useQuery<GrowthHistoryView>({
    queryKey: portalKeys.growthHistory,
    queryFn: () => client.getGrowthHistory(),
  });
}

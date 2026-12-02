/**
 * The app's build identity and the projection status. The time zone comes
 * from the session (`useTimeZone`).
 *
 * One query and nothing else. There is nothing to authorise from a browser,
 * so there is no mutation on this screen.
 */

import { useQuery } from "@tanstack/react-query";

import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import type { SettingsView } from "@/lib/types";

export function useSettings() {
  const client = usePortalClient();

  return useQuery<SettingsView>({
    queryKey: portalKeys.settings,
    queryFn: () => client.getSettings(),
  });
}

/**
 * The signed-in session, and the time zone it carries.
 *
 * One cached query: the auth boundary reads it before any route renders, so
 * every screen below it can read the zone synchronously.
 */

import { useQuery } from "@tanstack/react-query";

import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import { browserTimeZone, isValidTimeZone } from "@/lib/zoned-time";

export function useSession() {
  const client = usePortalClient();

  return useQuery({
    queryKey: portalKeys.session,
    queryFn: () => client.getSession(),
  });
}

/**
 * The CRM's configured time zone, or the browser's when the session carries
 * none (or one this browser does not know).
 */
export function useTimeZone(): string {
  const zone = useSession().data?.timeZone ?? null;
  return zone !== null && isValidTimeZone(zone) ? zone : browserTimeZone();
}

/**
 * Sign out, and leave nothing customer-shaped behind.
 *
 * One home for the rule, because two places offer it: the avatar menu and
 * the Settings page. Every cached entry except the session is customer data,
 * so all of it goes. The session query is kept and overwritten instead of
 * removed: a removed query leaves its mounted observer bound to a destroyed
 * entry, so the gate would keep rendering the signed-in shell.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";

import { usePortalClient } from "@/lib/portal-client";
import { portalKeys, SIGNED_OUT_SESSION } from "@/lib/query-client";
import { routes } from "@/lib/routes";

export function useSignOut() {
  const client = usePortalClient();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();

  return useMutation({
    mutationFn: () => client.signOut(),
    onSuccess: () => {
      queryClient.removeQueries({
        predicate: (entry) => entry.queryKey[1] !== "session",
      });
      queryClient.setQueryData(portalKeys.session, SIGNED_OUT_SESSION);
      navigate(routes.signIn, { replace: true });
    },
  });
}

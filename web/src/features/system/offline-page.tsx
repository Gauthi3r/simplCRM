/**
 * Offline. Honest rather than stale: the portal holds customer records in
 * memory only, so with no connection there is nothing safe to show. Retry
 * re-reads the session and, only once that succeeds, returns to the validated
 * route the operator came from, or to Home when there is none.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useLocation, useSearch } from "wouter";

import { RiRefreshLine, RiWifiOffLine } from "@remixicon/react";

import { Button } from "@/components/base/buttons/button";
import { PageHeadline } from "@/components/page";
import { isOfflineError } from "@/lib/errors";
import { useFixtureToolbar, usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import {
  buildOfflineHref,
  parseReturnPath,
  routes,
  sanitizeReturnPath,
} from "@/lib/routes";
import { usePageTitle } from "@/lib/use-page-title";

/**
 * The offline boundary for one screen's query.
 *
 * A failed refetch keeps its previous data in TanStack Query, so a page that
 * renders `query.data` will happily show yesterday's customers behind an
 * offline failure. Every data screen calls this and hides its body when it
 * returns true, which is why the check has to be cheap and synchronous rather
 * than something the redirect resolves later.
 *
 * The route the operator was on is carried across as a validated return path,
 * so Retry puts them back where they were instead of on Home.
 */
export function useOfflineBoundary(error: unknown): boolean {
  const isOffline = isOfflineError(error);
  const [location, navigate] = useLocation();
  const search = useSearch();

  useEffect(() => {
    if (!isOffline || location === routes.offline) {
      return;
    }

    const from = search ? `${location}?${search}` : location;
    navigate(buildOfflineHref(from), { replace: true });
  }, [isOffline, location, search, navigate]);

  return isOffline;
}

export function OfflinePage({ returnTo }: { returnTo?: string } = {}) {
  usePageTitle("Offline");
  const client = usePortalClient();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const search = useSearch();
  const toolbar = useFixtureToolbar();

  // The prop wins when a caller supplies one; otherwise the URL carries it,
  // so a reload on this screen still remembers where to go back to. Both go
  // through the sanitiser: a prop is a code path rather than a URL, which is
  // exactly why it is tempting to trust, and trusting it would leave a second
  // way to reach `navigate` unchecked.
  const safeReturn = sanitizeReturnPath(returnTo) ?? parseReturnPath(search);

  /**
   * Nothing customer-shaped may sit behind this screen. The session entry is
   * overwritten rather than removed elsewhere, so it is left alone here too:
   * removing a query with a mounted observer strands that observer.
   */
  useEffect(() => {
    queryClient.removeQueries({
      predicate: (entry) => entry.queryKey[1] !== "session",
    });
  }, [queryClient]);

  const retry = useMutation({
    mutationFn: () => client.getSession(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: portalKeys.all });
      navigate(safeReturn ?? routes.home, { replace: true });
    },
  });

  return (
    <div className="min-h-dvh bg-background-full">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-6 px-4 py-10">
        {/* This screen sits outside the shell, so the fixture controls are
            repeated here: without them a reviewer who switches to Offline can
            only get back by reloading, which also discards their other changes. */}
        {toolbar ? <div className="flex justify-end">{toolbar}</div> : null}

        <PageHeadline
          eyebrow={
            <span className="inline-flex items-center gap-2">
              <RiWifiOffLine aria-hidden className="size-4" />
              Offline
            </span>
          }
          answer="No connection."
          secondary="Customer records need a connection."
        />

        <div className="flex flex-col items-start gap-2">
          <Button
            leadingIcon={RiRefreshLine}
            onClick={() => retry.mutate()}
            disabled={retry.isPending}
            className="max-md:h-11"
          >
            {retry.isPending ? "Checking…" : "Retry"}
          </Button>
          {retry.isError ? (
            <output className="text-body-regular text-text-secondary">Still no connection.</output>
          ) : null}
        </div>
      </div>
    </div>
  );
}

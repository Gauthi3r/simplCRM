/**
 * The authentication gate.
 *
 * Children render only once `getSession()` has resolved signed in, so no
 * screen can flash customer chrome before the session is known.
 *
 * The three failure shapes are kept apart deliberately. Offline gets the
 * offline screen. A recoverable read failure gets Retry, because "we could not
 * ask" is not "you are signed out", and showing the Google button there sends
 * a signed-in operator through a sign-in they do not need. Only a successful
 * read that says `signedIn: false` gets the sign-in page.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";

import { Button } from "@/components/base/buttons/button";
import { ErrorState, LoadingState, PAGE_CONTAINER_CLASS } from "@/components/page";
import { SignInPage } from "@/features/auth/sign-in-page";
import {
  OfflinePage,
  useOfflineBoundary,
} from "@/features/system/offline-page";
import { errorMessage } from "@/lib/errors";
import { usePortalClient } from "@/lib/portal-client";
import { portalKeys, SIGNED_OUT_SESSION } from "@/lib/query-client";
import { useSession } from "@/lib/use-session";
import { cx } from "@/utils/cx";

export function AuthBoundary({ children }: { children: ReactNode }) {
  const session = useSession();
  const client = usePortalClient();
  const queryClient = useQueryClient();
  const signedIn = session.data?.signedIn === true;
  const isOffline = useOfflineBoundary(session.error);

  /**
   * A signed-in session we can currently prove.
   *
   * `session.data` is not enough on its own. React Query keeps the last
   * successful payload when a *refetch* fails, so after a background session
   * check goes down the query reads `{ isError: true, data: { signedIn: true } }`.
   * Trusting `data.signedIn` there left every customer record in memory while
   * the gate was already showing an error screen over the top of them.
   */
  const hasProvenSession = signedIn && !session.isError;

  /**
   * With no provable signed-in session, no customer payload may sit in the
   * cache. The sign-out handler already clears it, but a route can re-mount
   * and refetch in the same commit as the session flip, so the invariant is
   * enforced here where it is actually stated rather than in the one button
   * that triggers it. A failed read counts: we cannot prove anyone is signed
   * in, so nothing customer-shaped is allowed to linger.
   */
  useEffect(() => {
    if (!hasProvenSession) {
      queryClient.removeQueries({
        predicate: (entry) => entry.queryKey[1] !== "session",
      });
    }
  }, [hasProvenSession, queryClient]);

  const chooseAnotherAccount = useMutation({
    mutationFn: () => client.signOut(),
    onSuccess: () => {
      queryClient.removeQueries({
        predicate: (entry) => entry.queryKey[1] !== "session",
      });
      queryClient.setQueryData(portalKeys.session, SIGNED_OUT_SESSION);
    },
  });

  if (session.isPending) {
    // The same width and top inset the shell uses, so when the session lands
    // the skeletons are replaced in place rather than the whole page jumping.
    return (
      <div className={cx(PAGE_CONTAINER_CLASS, "pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-6 md:pt-16")}>
        <LoadingState label="Checking your session" />
      </div>
    );
  }

  if (isOffline) {
    return <OfflinePage />;
  }

  if (session.isError) {
    return (
      <div className={cx(PAGE_CONTAINER_CLASS, "flex max-w-3xl flex-col gap-3 py-8 md:py-16")}>
        <ErrorState
          title="Could not check your session"
          description={errorMessage(
            session.error,
            "The CRM could not confirm who you are signed in as.",
          )}
          onRetry={() => void session.refetch()}
          retrying={session.isFetching}
        />
        <div className="flex flex-col items-start gap-2">
          <Button
            variant="secondary"
            onClick={() => chooseAnotherAccount.mutate()}
            disabled={chooseAnotherAccount.isPending}
            className="max-md:h-11"
          >
            {chooseAnotherAccount.isPending
              ? "Signing out…"
              : "Choose another account"}
          </Button>
          {chooseAnotherAccount.isError ? (
            <output className="block text-body-regular text-text-secondary">
              Could not sign out. Try again.
            </output>
          ) : null}
        </div>
      </div>
    );
  }

  if (!signedIn) {
    return <SignInPage />;
  }

  return <>{children}</>;
}

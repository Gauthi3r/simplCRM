/**
 * Sign in. One action, no marketing: the CRM is private and nobody arrives
 * here by accident. Who may get past it is decided on the server (the
 * operator allowlist, a verified email and the `crmAdmin` claim), never here.
 *
 * The page's `<h1>` sits behind the wordmark for assistive technology, so the
 * mark stays decorative.
 */

import { RiGoogleFill } from "@remixicon/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";

import { Button } from "@/components/base/buttons/button";
import { ErrorState, SurfaceCard } from "@/components/page";
import { Wordmark } from "@/components/shell/wordmark";
import { errorMessage } from "@/lib/errors";
import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import { routes } from "@/lib/routes";
import { usePageTitle } from "@/lib/use-page-title";

export function SignInPage() {
  usePageTitle("Sign In");
  const client = usePortalClient();
  const queryClient = useQueryClient();
  const [location, navigate] = useLocation();

  const signIn = useMutation({
    mutationFn: () => client.signIn(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: portalKeys.session });
      // The consent screen is the one route that arrives from outside the
      // app carrying something that cannot be recreated here: an agent's
      // connection request, which expires in ten minutes. Sending the operator
      // to Home would drop it, so signing in there stays there.
      if (location !== routes.connect) {
        navigate(routes.home, { replace: true });
      }
    },
  });

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background-full px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex justify-center">
          <Wordmark asLink={false} />
          <h1 className="sr-only">Sign in to SimplCRM</h1>
        </div>

        <SurfaceCard>
          {signIn.isError ? (
            <ErrorState
              title="Sign-in did not complete"
              description={errorMessage(signIn.error, "Try again.")}
            />
          ) : null}

          <Button
            leadingIcon={RiGoogleFill}
            className="h-11 w-full"
            onClick={() => signIn.mutate()}
            disabled={signIn.isPending}
          >
            {signIn.isPending ? "Signing in…" : "Continue with Google"}
          </Button>
        </SurfaceCard>
      </div>
    </div>
  );
}

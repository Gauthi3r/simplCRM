/**
 * Customer detail.
 *
 * One component, used three ways: as a full screen on a phone, where it owns
 * its shell and a Back link to the list; `embedded` beside the list in the
 * desktop two-pane Customers grid.
 *
 * The sheets use local state rather than URL state. Nothing links to them, so
 * there is nothing for a shared link or a Back press to restore. The list
 * filters remain in the query string because Back does need to restore those.
 */

import { useState } from "react";
import { useSearch } from "wouter";

import { AppShell } from "@/components/app-shell";
import { EmptyState, ErrorState, LoadingState } from "@/components/page";
import { CustomerHeader } from "@/features/customer/customer-header";
import { CustomerNotes } from "@/features/customer/customer-notes";
import { FollowUps } from "@/features/customer/follow-ups";
import { FollowUpSheet } from "@/features/customer/follow-up-sheet";
import { deriveOnboardingTrail } from "@/features/customer/onboarding";
import { OnboardingTrail } from "@/features/customer/onboarding-trail";
import { NoteSheet } from "@/features/customer/note-sheet";
import { useCustomer } from "@/features/customer/use-customer";
import { useOfflineBoundary } from "@/features/system/offline-page";
import { errorMessage, isNotFoundError } from "@/lib/errors";
import { buildCustomerSearch, parseCustomerQuery, routes } from "@/lib/routes";
import { displayNameFor } from "@/lib/format";
import { usePageTitle } from "@/lib/use-page-title";

export function CustomerDetail({
  accountId,
  embedded = false,
}: {
  accountId: string;
  embedded?: boolean;
}) {
  const search = useSearch();
  const customer = useCustomer(accountId);
  const account = customer.data?.account;
  usePageTitle(
    account ? displayNameFor(account.displayName, account.currentEmail) : "Customer",
  );

  const [noteOpen, setNoteOpen] = useState(false);
  const [followUpOpen, setFollowUpOpen] = useState(false);

  const isOffline = useOfflineBoundary(customer.error);
  // Only a genuine missing record is a dead link. A projection that could not
  // be served yet is retryable, and telling the operator the account does not
  // exist would be a lie they might act on.
  const isMissing = isNotFoundError(customer.error);

  const body = (
    <>
      {customer.isPending && !isOffline ? <LoadingState label="Loading customer" /> : null}

      {isMissing && !isOffline ? (
        <EmptyState
          title="Customer not found"
          description="No customer matches this link."
        />
      ) : null}

      {customer.isError && !isOffline && !isMissing ? (
        <ErrorState
          title="Could not load this customer"
          description={errorMessage(customer.error, "This customer could not be loaded.")}
          onRetry={() => void customer.refetch()}
          retrying={customer.isFetching}
        />
      ) : null}

      {customer.data && !isOffline ? (
        <>
          <CustomerHeader
            account={customer.data.account}
            now={customer.data.asOf}
            onAddNote={() => setNoteOpen(true)}
            headingLevel={embedded ? 2 : 1}
          />

          {/* Where this account has got to and where it stopped, derived from
              the same response as everything else on the screen. */}
          <OnboardingTrail trail={deriveOnboardingTrail(customer.data)} />

          <FollowUps
            accountId={accountId}
            followUps={customer.data.followUps}
            onAdd={() => setFollowUpOpen(true)}
          />

          <CustomerNotes notes={customer.data.notes} />

          <NoteSheet accountId={accountId} open={noteOpen} onOpenChange={setNoteOpen} />
          <FollowUpSheet
            accountId={accountId}
            now={customer.data.asOf}
            open={followUpOpen}
            onOpenChange={setFollowUpOpen}
          />
        </>
      ) : null}
    </>
  );

  if (embedded) {
    return <div className="flex flex-col gap-8">{body}</div>;
  }

  // Back rebuilds the list route from this screen's own query string, so a
  // filtered list survives the round trip and a direct link still works.
  const backHref = `${routes.customers}${buildCustomerSearch(parseCustomerQuery(search))}`;

  return (
    <AppShell backHref={backHref} contentClassName="flex flex-col gap-8">
      {body}
    </AppShell>
  );
}

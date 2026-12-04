/**
 * Connect an agent: the consent step of the CRM's MCP sign-in.
 *
 * An MCP client (Claude, Cursor, any agent that speaks OAuth) sends the
 * operator here from `/oauth/authorize` with a request id. The screen renders
 * inside the auth boundary, so the operator signs in first if they need to
 * and the URL keeps the request. Approve and
 * Deny are operations on `crmPortalApi`, which is the point of putting consent
 * here rather than on a page of its own: the same gate that guards every
 * customer record decides who may grant access to all of them.
 *
 * What the screen shows is chosen for someone deciding on a phone, possibly
 * after following a link they did not create:
 *
 * - The app's name is labelled as what it calls itself. Anyone registering a
 *   client can pick any name, "Claude" included.
 * - Where the approval is sent is shown in words and as a host, because that
 *   is the part the server actually checked. The words come from the
 *   server's own classification of the address, and the page navigates only
 *   to that same origin (`safeExternalRedirect`).
 * - What the connection can and cannot do is spelled out, since the answer
 *   ("every customer record, and permanent notes") is the whole decision.
 *
 * Opened from the avatar menu ("Connected agents") there is no request in
 * the address, so the page explains where a connection starts instead of
 * reporting a dead end. The agents already connected, and Revoke, are on
 * Settings.
 */

import { RiErrorWarningLine } from "@remixicon/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearch } from "wouter";

import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/base/buttons/button";
import { LinkButton } from "@/components/base/buttons/link-button";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeadline,
  SurfaceCard,
} from "@/components/page";
import { FactList } from "@/features/customer/parts";
import { BackLink } from "@/features/settings/back-link";
import { useOfflineBoundary } from "@/features/system/offline-page";
import { errorMessage, isNotFoundError } from "@/lib/errors";
import {
  describeReturnAddress,
  externalNavigation,
  safeExternalRedirect,
} from "@/lib/external-redirect";
import { formatDayAndTime } from "@/lib/format";
import { useTimeZone } from "@/lib/use-session";
import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import { parseConnectionRequestId, routes } from "@/lib/routes";
import type { ConnectionRequest } from "@/lib/types";
import { usePageTitle } from "@/lib/use-page-title";

const EXPIRED_TITLE = "This request has expired";
const EXPIRED_DESCRIPTION =
  "Connection requests last ten minutes and can be answered once. Start the connection again from your agent.";

const CAN = [
  "Read today's list, the customer list and every customer record",
  "Add notes to a customer, which are permanent",
  "Set and complete a customer's follow-ups",
];

const CANNOT = [
  "Change anything in your product, Firebase or Stripe",
  "Send email or messages",
  "Approve other connections",
];

function Capabilities({ label, items }: { label: string; items: readonly string[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-body-medium text-text-primary">{label}</h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-body-regular text-text-secondary">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function RequestCard({ requestId, request }: { requestId: string; request: ConnectionRequest }) {
  const timeZone = useTimeZone();
  const client = usePortalClient();
  const [leavingFor, setLeavingFor] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const returnAddress = describeReturnAddress(request.returnsTo, request.returnsToKind);
  const name = request.clientName ?? "An app with no name";

  const decide = useMutation({
    mutationFn: (choice: "approve" | "deny") =>
      choice === "approve"
        ? client.approveConnection(requestId)
        : client.denyConnection(requestId),
    onSuccess: ({ redirectUrl }) => {
      const safe = safeExternalRedirect(redirectUrl, request.returnsTo);
      if (safe === null) {
        setRefused(true);
        return;
      }
      setLeavingFor(new URL(safe).host);
      externalNavigation.assign(safe);
    },
  });

  const busy = decide.isPending || leavingFor !== null;

  return (
    <section aria-label="Connection request" className="max-w-xl">
      <SurfaceCard>
        <div className="flex flex-col gap-1.5">
          <h2 data-sentence className="text-crm-section text-text-primary">
            {name} wants to connect to your CRM
          </h2>
          <p className="text-body-regular text-text-secondary">
            Only approve this if you started this connection yourself a moment ago. The name is
            what the app calls itself; where it returns to is what the CRM checked.
          </p>
        </div>

        <FactList
          facts={[
            { term: "Returns to", value: `${returnAddress.label} (${returnAddress.host})` },
            { term: "Request expires", value: formatDayAndTime(request.expiresAt, timeZone) },
          ]}
        />

        {returnAddress.warning === null ? null : (
          <p role="alert" className="flex items-start gap-2 text-body-medium text-danger-text">
            <RiErrorWarningLine aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {returnAddress.warning}
          </p>
        )}

        <Capabilities label="It will be able to" items={CAN} />
        <Capabilities label="It will not be able to" items={CANNOT} />

        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => decide.mutate("approve")}
            disabled={busy}
            className="max-md:h-11 max-md:flex-1"
          >
            {decide.isPending && decide.variables === "approve" ? "Approving…" : "Approve"}
          </Button>
          <Button
            variant="secondary"
            onClick={() => decide.mutate("deny")}
            disabled={busy}
            className="max-md:h-11 max-md:flex-1"
          >
            {decide.isPending && decide.variables === "deny" ? "Denying…" : "Deny"}
          </Button>
        </div>

        {leavingFor !== null ? (
          <p aria-live="polite" className="text-body-regular text-text-secondary">
            Returning to {leavingFor}…
          </p>
        ) : null}

        {decide.isError ? (
          <p role="alert" className="text-body-regular text-text-primary">
            {isNotFoundError(decide.error)
              ? EXPIRED_DESCRIPTION
              : errorMessage(decide.error, "The CRM could not record your answer. Try again.")}
          </p>
        ) : null}

        {refused ? (
          <p role="alert" className="text-body-regular text-text-primary">
            The CRM returned an address it should not have, so this page stayed here. Nothing
            was sent to the app.
          </p>
        ) : null}
      </SurfaceCard>
    </section>
  );
}

/**
 * The page with no request in its address: what an operator sees opening
 * "Connected agents" from the avatar menu. The connection cannot start here;
 * this says where it does start and what happens next, in three steps.
 */
function HowToConnect() {
  const address =
    typeof window === "undefined" ? "/mcp" : `${window.location.origin}/mcp`;

  return (
    <section aria-label="How to connect an agent" className="max-w-xl">
      <SurfaceCard title="How an Agent Connects">
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-body-regular text-text-primary">
          <li>
            In your agent (Claude, Cursor or any MCP client), add a connector with this address:
            <span className="block text-body-medium break-words">{address}</span>
          </li>
          <li>The agent asks you to sign in and opens this page with its request.</li>
          <li>
            You check who is asking and press Approve or Deny. A request lasts ten minutes.
          </li>
        </ol>
        <p className="text-body-regular text-text-secondary">
          Claude, Claude Code and Cursor work as they are. Another agent may need its return
          address added to the CRM's configuration first; its error message names the address.
          Connected agents are listed on Settings, where you can revoke one.
        </p>
        <Link href={routes.home} asChild>
          <LinkButton href={routes.home} className="min-h-11 self-start">
            Go to Home
          </LinkButton>
        </Link>
      </SurfaceCard>
    </section>
  );
}

export function ConnectPage() {
  usePageTitle("Connect an Agent");
  const client = usePortalClient();
  const requestId = parseConnectionRequestId(useSearch());

  const request = useQuery({
    queryKey: portalKeys.connection(requestId ?? ""),
    queryFn: () => client.getConnectionRequest(requestId ?? ""),
    enabled: requestId !== null,
  });
  const isOffline = useOfflineBoundary(request.error);

  const heading = (
    <div className="flex flex-col gap-3">
      <BackLink />
      <PageHeadline
        eyebrow="Connected Agents"
        answer={
          requestId === null ? "No agent is asking to connect." : "Approve or deny an agent."
        }
        secondary={
          requestId === null
            ? "The agent starts the connection, and you approve it here."
            : "Approve only a connection you started yourself."
        }
      />
    </div>
  );

  if (requestId === null) {
    return (
      <AppShell>
        {heading}
        <HowToConnect />
      </AppShell>
    );
  }

  return (
    <AppShell>
      {heading}

      {request.isPending && !isOffline ? (
        <LoadingState label="Loading the request" rows={2} />
      ) : null}

      {request.isError && !isOffline && isNotFoundError(request.error) ? (
        <EmptyState title={EXPIRED_TITLE} description={EXPIRED_DESCRIPTION} className="max-w-xl" />
      ) : null}

      {request.isError && !isOffline && !isNotFoundError(request.error) ? (
        <ErrorState
          title="Could not load the request"
          description={errorMessage(request.error, "The request could not be loaded.")}
          onRetry={() => void request.refetch()}
          retrying={request.isFetching}
        />
      ) : null}

      {request.data && !isOffline ? (
        <RequestCard requestId={requestId} request={request.data} />
      ) : null}
    </AppShell>
  );
}

/**
 * "Connected Agents" on Settings: every agent the operator has approved over
 * MCP, and Revoke.
 *
 * Revoke takes two presses on purpose. The first asks, in words, what will
 * happen (the agent loses access at once and has to connect again); only
 * the second calls the server. The server withdraws the grant and deletes
 * its tokens, so the agent's next request is refused.
 *
 * The name is what the app registered itself as, so it is labelled as a
 * claim, exactly as on the consent screen. Nothing secret is on the wire or
 * on screen: the list carries ids and dates only.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/base/buttons/button";
import { ErrorState, LoadingState, SurfaceCard } from "@/components/page";
import { errorMessage } from "@/lib/errors";
import { formatDayAndTime } from "@/lib/format";
import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import type { ConnectionSummary } from "@/lib/types";
import { useTimeZone } from "@/lib/use-session";

const NO_NAME = "An app with no name";

function AgentRow({
  agent,
  confirming,
  busy,
  onAsk,
  onCancel,
  onConfirm,
}: {
  agent: ConnectionSummary;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const timeZone = useTimeZone();
  const name = agent.clientName ?? NO_NAME;

  return (
    <li className="flex flex-col gap-2 border-t border-hairline py-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body-medium break-words text-text-primary">{name}</span>
          <span className="text-body-regular text-text-secondary">
            Connected {formatDayAndTime(agent.connectedAt, timeZone)}
            {agent.lastRefreshedAt === null
              ? ""
              : ` · last used ${formatDayAndTime(agent.lastRefreshedAt, timeZone)}`}
          </span>
        </div>
        {confirming ? null : (
          <Button
            variant="secondary"
            size="small"
            onClick={onAsk}
            disabled={busy}
            aria-label={`Revoke ${name}`}
            className="max-md:h-11"
          >
            Revoke
          </Button>
        )}
      </div>
      {confirming ? (
        <fieldset aria-label={`Confirm revoking ${name}`} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <p className="text-body-regular text-text-primary">
            {name} loses access to the CRM at once. To use it again, connect it again from the agent.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" size="small" onClick={onConfirm} disabled={busy} className="max-md:h-11">
              {busy ? "Revoking…" : "Revoke Access"}
            </Button>
            <Button variant="secondary" size="small" onClick={onCancel} disabled={busy} className="max-md:h-11">
              Cancel
            </Button>
          </div>
        </fieldset>
      ) : null}
    </li>
  );
}

export function ConnectedAgents() {
  const client = usePortalClient();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<string | null>(null);

  const connections = useQuery({
    queryKey: portalKeys.connections,
    queryFn: () => client.listConnections(),
  });

  const revoke = useMutation({
    mutationFn: (grantId: string) => client.revokeConnection(grantId),
    onSuccess: async () => {
      setConfirming(null);
      await queryClient.invalidateQueries({ queryKey: portalKeys.connections });
    },
  });

  return (
    <div className="max-w-4xl">
      <SurfaceCard
        title="Connected Agents"
        info="Agents you approved over MCP. A connection lapses after thirty days without use."
      >
        {connections.isPending ? <LoadingState label="Loading connected agents" rows={2} /> : null}

        {connections.isError ? (
          <ErrorState
            title="Could not load connected agents"
            description={errorMessage(connections.error, "The list could not be loaded.")}
            onRetry={() => void connections.refetch()}
            retrying={connections.isFetching}
          />
        ) : null}

        {connections.data && connections.data.connections.length === 0 ? (
          <p className="text-body-regular text-text-primary">
            No agent is connected. An agent connects from its own settings, with this CRM's /mcp
            address, and you approve it here in the app.
          </p>
        ) : null}

        {connections.data && connections.data.connections.length > 0 ? (
          <ul aria-label="Connected agents list" className="flex flex-col">
            {connections.data.connections.map((agent) => (
              <AgentRow
                key={agent.grantId}
                agent={agent}
                confirming={confirming === agent.grantId}
                busy={revoke.isPending}
                onAsk={() => {
                  revoke.reset();
                  setConfirming(agent.grantId);
                }}
                onCancel={() => setConfirming(null)}
                onConfirm={() => revoke.mutate(agent.grantId)}
              />
            ))}
          </ul>
        ) : null}

        {connections.data?.truncated ? (
          <p className="text-body-regular text-text-secondary">
            Only the newest {connections.data.connections.length} connections are listed.
          </p>
        ) : null}

        {revoke.isError ? (
          <p role="alert" className="text-body-regular text-text-primary">
            {errorMessage(revoke.error, "The connection could not be revoked. Try again.")}
          </p>
        ) : null}
      </SurfaceCard>
    </div>
  );
}

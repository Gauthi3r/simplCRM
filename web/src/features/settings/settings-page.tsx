/**
 * Settings, opened from the avatar menu.
 *
 * Three cards and one action. "This App" describes the code the operator is
 * looking at, how fresh the projection behind every other screen is and the
 * time zone the CRM keeps its days in. "Sources" says what feeds the records
 * and whether the morning wake-up is on: a source that is not connected reads
 * "Not tracked", never as a zero. "Connected Agents" lists the agents the
 * operator approved over MCP, each with Revoke (`./connected-agents`). The opening sentence says the freshness in
 * words. No secret name and no secret value appears here, and none is
 * available to: the browser holds public Firebase configuration and nothing
 * else.
 *
 * Sign out clears every cached customer payload before it navigates, which is
 * the whole of the app's data retention story: nothing is written to disk, so
 * there is nothing else to clear.
 */

import { RiLogoutBoxRLine } from "@remixicon/react";

import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/base/buttons/button";
import {
  countPhrase,
  ErrorState,
  LoadingState,
  PageHeadline,
  SurfaceCard,
} from "@/components/page";
import { FactList } from "@/features/customer/parts";
import { BackLink } from "@/features/settings/back-link";
import { ConnectedAgents } from "@/features/settings/connected-agents";
import { isSourceConnected } from "@/features/home/running";
import { useStatus } from "@/features/home/use-status";
import { useSettings } from "@/features/settings/use-settings";
import { useOfflineBoundary } from "@/features/system/offline-page";
import { errorMessage } from "@/lib/errors";
import { formatDayAndTime } from "@/lib/format";
import { useTimeZone } from "@/lib/use-session";
import { useSignOut } from "@/lib/use-sign-out";
import { usePageTitle } from "@/lib/use-page-title";

/**
 * "All 8 customer records were updated in the last day." / "1 of 8 customer
 * records has not been updated for over a day." True at zero and one. (Not
 * "refreshed": the screen's test forbids anything that reads like a token
 * name, and "refresh" is one.)
 */
export function freshnessSentence(projectionCount: number, staleCount: number): string {
  if (projectionCount === 0) {
    return "No customer records yet.";
  }
  if (staleCount === 0) {
    return projectionCount === 1
      ? "The one customer record was updated in the last day."
      : `All ${projectionCount} customer records were updated in the last day.`;
  }
  return `${staleCount} of ${countPhrase(projectionCount, "customer record", "customer records")} ${
    staleCount === 1 ? "has" : "have"
  } not been updated for over a day.`;
}

/** "09:00 every day" for the common daily cron; the raw expression otherwise. */
export function scheduleText(schedule: string): string {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(schedule.trim());
  if (!match) return schedule;
  return `${match[2]?.padStart(2, "0")}:${match[1]?.padStart(2, "0")} every day`;
}

export function SettingsPage() {
  usePageTitle("Settings");
  const settings = useSettings();
  const status = useStatus();
  const timeZone = useTimeZone();
  const isOffline = useOfflineBoundary(settings.error);
  const signOut = useSignOut();
  const data = settings.data && !isOffline ? settings.data : null;

  return (
    <AppShell>
      <div className="flex flex-col gap-3">
        <BackLink />
        <PageHeadline
          eyebrow="Settings"
          answer={
            data
              ? freshnessSentence(data.projectionCount, data.staleProjectionCount)
              : "Settings."
          }
        />
      </div>

      {settings.isPending && !isOffline ? <LoadingState label="Loading settings" rows={3} /> : null}

      {settings.isError && !isOffline ? (
        <ErrorState
          title="Could not load settings"
          description={errorMessage(settings.error, "Settings could not be loaded.")}
          onRetry={() => void settings.refetch()}
          retrying={settings.isFetching}
        />
      ) : null}

      {data ? (
        <div className="grid max-w-4xl gap-4 lg:grid-cols-2">
          <section aria-label="App status">
            <SurfaceCard title="This App">
              <FactList
                facts={[
                  { term: "Version", value: data.appVersion },
                  { term: "Build time", value: formatDayAndTime(data.builtAt, timeZone) },
                  { term: "Customer records", value: data.projectionCount },
                  { term: "Not updated for a day", value: data.staleProjectionCount },
                  { term: "Latest update", value: formatDayAndTime(data.latestProjectionAt, timeZone) },
                  { term: "Time zone", value: timeZone },
                ]}
              />
            </SurfaceCard>
          </section>

          {status.data ? (
            <div>
              <SurfaceCard title="Sources">
                <FactList
                  facts={[
                    { term: "Customers", value: "Firebase Auth" },
                    {
                      term: "Plans and payments",
                      value: isSourceConnected(status.data, "stripe") ? "Stripe" : "Not tracked",
                    },
                    {
                      term: "Product activity",
                      value: isSourceConnected(status.data, "activity") ? "Firestore" : "Not tracked",
                    },
                    {
                      term: "Morning wake-up",
                      value: status.data.wakeUp.enabled ? scheduleText(status.data.wakeUp.schedule) : "Off",
                    },
                  ]}
                />
              </SurfaceCard>
            </div>
          ) : null}
        </div>
      ) : null}

      {data ? <ConnectedAgents /> : null}

      <Button
        variant="secondary"
        leadingIcon={RiLogoutBoxRLine}
        className="self-start max-md:h-11"
        onClick={() => signOut.mutate()}
        disabled={signOut.isPending}
      >
        {signOut.isPending ? "Signing Out…" : "Sign Out"}
      </Button>
    </AppShell>
  );
}

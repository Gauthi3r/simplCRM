/**
 * Home (`/home`): what happened since yesterday, who needs the operator, and
 * whether everything is running.
 *
 * Five reads, each on its own so one failure never hides the rest:
 * - the customer list (the same cached query Customers and Growth share):
 *   the sentence, the four stat cards and Latest, all derived in the browser
 *   (`home-figures.ts`, `latest-feed.ts`) so the screens cannot disagree;
 * - the attention list (`today`): Needs You (`needs-you.ts`) and the count in
 *   the sentence;
 * - the status: Running by Itself (`running.ts`);
 * - the monthly revenue (`revenueStatus`, from Stripe via the server);
 * - the session's time zone, which every day boundary here uses.
 *
 * Layout: on a phone the sentence, the 2x2 stat cards, Needs You, Latest,
 * then Running by Itself (below 1280px too, where Latest needs the full width
 * for its columns). From 1280px Latest takes the left column and the two
 * cards stack on the right.
 */

import { AppShell } from "@/components/app-shell";
import {
  ErrorState,
  LoadingState,
  PageHeadline,
  StatCard,
} from "@/components/page";
import { useCustomers } from "@/features/customers/use-customers";
import { useOfflineBoundary } from "@/features/system/offline-page";
import { errorMessage, isOfflineError } from "@/lib/errors";
import { DEFAULT_CUSTOMER_QUERY } from "@/lib/routes";
import type { CustomerListView, RevenueView } from "@/lib/types";
import { useTimeZone } from "@/lib/use-session";

import {
  dayKeyIn,
  deltaText,
  headlineAnswer,
  headlineSecondary,
  longDayLabel,
  payingFigure,
  payingSubText,
  revenueCaveat,
  signupCount,
  subscriptionCount,
  trialsEnding,
  trialsSubText,
  type DatedCount,
} from "./home-figures";
import { latestFeed } from "./latest-feed";
import { LatestSection } from "./latest-section";
import { needsYouItems } from "./needs-you";
import { NeedsYouCard } from "./needs-you-card";
import { agentLine, firebaseLine, stripeLine } from "./running";
import { RunningCard } from "./running-card";
import { useRevenueStatus } from "./use-revenue-status";
import { useStatus } from "./use-status";
import { useToday } from "./use-today";
import { usePageTitle } from "@/lib/use-page-title";

function datedStat(
  count: DatedCount,
  label: string,
  sparkLabel: string,
  tone: "ink" | "positive",
) {
  return (
    <StatCard
      label={label}
      period="7 days"
      value={count.total}
      sub={deltaText(count.delta)}
      subTone={count.delta > 0 ? "positive" : "neutral"}
      sparkline={{
        label: sparkLabel,
        points: count.days.map((day) => ({ label: day.label, value: day.count })),
        tone,
      }}
    />
  );
}

function Figures({
  list,
  needYou,
  revenue,
  timeZone,
}: {
  list: CustomerListView;
  /** Distinct customers on Needs You, or null while it loads or after a failed read. */
  needYou: number | null;
  /** Undefined while loading or after a failed read: the card then shows no amount. */
  revenue: RevenueView | null | undefined;
  timeZone: string;
}) {
  const { customers, asOf } = list;
  const signups = signupCount(customers, asOf, timeZone);
  const subscriptions = subscriptionCount(customers, asOf, timeZone);
  const paying = payingFigure(customers, revenue);
  const trials = trialsEnding(customers, asOf);
  const today = dayKeyIn(asOf, timeZone);

  return (
    <>
      <PageHeadline
        eyebrow={today ? longDayLabel(today) : undefined}
        answer={headlineAnswer(signups.sinceYesterday, subscriptions.sinceYesterday)}
        secondary={headlineSecondary(needYou)}
      />

      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        {datedStat(
          signups,
          "New Sign-ups",
          "Sign-ups per day, last 7 complete days",
          "ink",
        )}
        {datedStat(
          subscriptions,
          "New Subscriptions",
          "First paid activations per day, last 7 complete days",
          "positive",
        )}
        <StatCard
          label="Paying Customers"
          period="today"
          value={paying.paying}
          sub={payingSubText(paying)}
          subTone="neutral"
          info={revenueCaveat(revenue) ?? undefined}
        />
        <StatCard
          label="Trials Ending"
          period="next 7 days"
          value={trials.total}
          sub={trialsSubText(trials)}
        />
      </div>
    </>
  );
}

export function HomePage() {
  usePageTitle("Home");
  const customers = useCustomers(DEFAULT_CUSTOMER_QUERY);
  const today = useToday();
  const status = useStatus();
  const revenue = useRevenueStatus();
  const timeZone = useTimeZone();

  const isOffline = useOfflineBoundary(
    isOfflineError(customers.error) ? customers.error : today.error,
  );

  // Only the list holds the page back: Needs You says it is checking on its
  // own. A data-less query that refetches (Retry) goes back to pending, so
  // waiting on the attention list here would blank the page on every retry.
  const loading = customers.isPending;

  const needsYou = needsYouItems(today.data);
  const needYou = today.data ? new Set(needsYou.map((item) => item.accountId)).size : null;
  const lines = [
    firebaseLine({ data: status.data, isError: status.isError }),
    stripeLine({ data: status.data, isError: status.isError }, revenue.data?.revenue),
    agentLine({ data: status.data, isError: status.isError }, timeZone),
  ];

  return (
    <AppShell brandOnPhone contentClassName="flex flex-col gap-8 md:gap-10">
      {isOffline ? null : loading ? (
        <LoadingState label="Loading Home" />
      ) : (
        <>
          {customers.data ? (
            <Figures
              list={customers.data}
              needYou={needYou}
              revenue={revenue.data?.revenue}
              timeZone={timeZone}
            />
          ) : (
            <ErrorState
              title="Home could not be loaded"
              description={errorMessage(
                customers.error,
                "The customer list could not be read.",
              )}
              onRetry={() => void customers.refetch()}
              retrying={customers.isFetching}
            />
          )}

          <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_23rem] xl:grid-rows-[auto_1fr] xl:gap-x-8 xl:gap-y-4">
            <div className="min-w-0 xl:col-start-2 xl:row-start-1">
              <NeedsYouCard
                items={needsYou}
                todayState={today.data ? "ready" : today.isError ? "error" : "loading"}
                todayError={today.error}
                onRetry={() => void today.refetch()}
                retrying={today.isFetching}
              />
            </div>

            <div className="min-w-0 xl:col-start-1 xl:row-span-2 xl:row-start-1">
              {customers.data ? (
                <LatestSection events={latestFeed(customers.data.customers, timeZone)} asOf={customers.data.asOf} />
              ) : null}
            </div>

            <div className="min-w-0 self-start xl:col-start-2 xl:row-start-2">
              <RunningCard lines={lines} />
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}

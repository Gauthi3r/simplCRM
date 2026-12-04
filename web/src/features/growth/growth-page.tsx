/**
 * Growth (`/growth`). Opens with a sentence: paying customers now, then how
 * many new customers went on to pay. Under it, for the chosen range: the
 * weekly sign-ups and first paid activations, the paying customers card, the
 * funnel from sign-up to paying and where sign-ups come from. Below them:
 * product activity, the commercial and health breakdowns, and the totals.
 * The funnel and the headline share one cohort rule (`growth-model.ts`).
 *
 * A card is a title and its data. A caveat that changes what a number means
 * sits behind the info icon beside the title (`InfoTip`); the period under
 * way and a recorded change stay on the card.
 *
 * The numbers are derived in the browser from the customer list (the same
 * cached response Customers renders) plus the recorded daily counts, and
 * keep the rules in `./growth-model`: complete periods only, the period under
 * way stated as text, no delta of a total unless the daily record supports
 * it, and every rate from cohorts whose window is complete.
 */

import { useState, type ReactNode } from "react";

import { Skeleton } from "@/components/base/skeleton/skeleton";
import { AppShell } from "@/components/app-shell";
import {
  CHART_COLORS,
  ChartFrame,
  ErrorState,
  LoadingState,
  PageHeadline,
  SectionHeader,
  SegmentedFilter,
  StatCard,
  SurfaceCard,
  countPhrase,
} from "@/components/page";
import { useRevenueStatus } from "@/features/home/use-revenue-status";
import { useCustomers } from "@/features/customers/use-customers";
import { ActivityChart, PayingChart, RecencyChart } from "@/features/growth/charts";
import {
  activityFootnote,
  activitySeries,
  funnelCaption,
  growthHeadline,
  inRange,
  payingCaption,
  payingSeries,
  RANGE_OPTIONS,
  recordedChangeSentence,
  signupFunnel,
  soFarSentence,
  type Funnel,
  type GrowthRange,
  type PayingSeries,
} from "@/features/growth/growth-model";
import { activityRecency } from "@/features/growth/recency";
import {
  activeTotal,
  COMMERCIAL_ORDER,
  HEALTH_ORDER,
  shareOf,
  signupSources,
  summarize,
  type CustomerStats,
} from "@/features/growth/stats";
import { useGrowthHistory } from "@/features/growth/use-growth-history";
import { useOfflineBoundary } from "@/features/system/offline-page";
import { errorMessage } from "@/lib/errors";
import { formatMoney } from "@/lib/money";
import { useTimeZone } from "@/lib/use-session";
import { DEFAULT_CUSTOMER_QUERY } from "@/lib/routes";
import type { CommercialState, CustomerListItem, ProductHealth } from "@/lib/types";
import { cx } from "@/utils/cx";
import { usePageTitle } from "@/lib/use-page-title";

const COMMERCIAL_LABELS: Record<CommercialState, string> = {
  signup: "Signed up, no trial",
  trial: "Trial",
  paying: "Paying",
  grace_period: "Grace period",
  lapsed: "Lapsed",
};

const HEALTH_LABELS: Record<ProductHealth, string> = {
  active: "Active",
  quiet: "Quiet",
  dormant: "Dormant",
  never_active: "Never active",
};

/**
 * Tables that do not scroll sideways on a phone: below 768px each row
 * becomes a small block, the header row is visually hidden and every cell
 * prints its column name from `data-label`.
 */
const STACK = {
  table: "w-full text-body-regular tabular-nums max-md:block",
  thead: "max-md:sr-only",
  th: "py-2 text-caption-1-regular text-text-secondary font-normal",
  tbody: "max-md:block",
  tr: "border-t border-hairline max-md:flex max-md:flex-col max-md:gap-1 max-md:py-3",
  rowHeader: "py-3 text-left text-body-medium text-text-primary max-md:py-0",
  td: cx(
    "py-3 text-right whitespace-nowrap text-text-primary max-md:flex max-md:justify-between max-md:gap-4 max-md:py-0",
    "max-md:before:text-text-secondary max-md:before:content-[attr(data-label)]",
  ),
} as const;

// ---------- the four cards under the headline ----------

function ActivityCard({
  series,
}: {
  series: ReturnType<typeof activitySeries>;
}) {
  const unit = series.period;

  return (
    <ChartFrame
      title="Sign-ups and Subscriptions"
      info={activityFootnote(series)}
      legend={[
        { label: "Sign-ups", color: CHART_COLORS.ink },
        { label: "Subscriptions", color: CHART_COLORS.paid },
      ]}
      headline={
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-crm-figure text-text-primary tabular-nums">{series.totals.signups}</span>
          <span className="text-body-regular text-text-secondary">
            {series.totals.signups === 1 ? "sign-up" : "sign-ups"} ·
          </span>
          <span className="text-body-medium text-accent-700">
            {countPhrase(series.totals.subscriptions, "subscription", "subscriptions")}
          </span>
        </p>
      }
      inProgressLabel={unit === "week" ? "This Week So Far" : "This Month So Far"}
      inProgress={soFarSentence(series.soFar)}
      valuesLabel={`Sign-ups and new subscriptions per complete ${unit}`}
      values={series.buckets.map((bucket) => ({
        label: bucket.title,
        value: `${countPhrase(bucket.signups, "sign-up", "sign-ups")}, ${countPhrase(
          bucket.subscriptions,
          "subscription",
          "subscriptions",
        )}`,
      }))}
    >
      <ActivityChart buckets={series.buckets} />
    </ChartFrame>
  );
}

function PayingCard({
  paying,
  grace,
  mrr,
  series,
}: {
  paying: number;
  grace: number;
  /** What Stripe bills per month, or null before the first computation or while loading. */
  mrr: { amount: number; currency: string } | null;
  /** Null while the daily record is still loading. */
  series: PayingSeries | null;
}) {
  const change = series ? recordedChangeSentence(series) : null;
  const rising = series?.kind === "recorded" && series.last.value > series.first.value;

  return (
    <ChartFrame
      title="Paying Customers"
      info={
        series
          ? series.kind === "cumulative"
            ? `${payingCaption(series)}. It never goes down: a cancellation has no date in the list.`
            : `${payingCaption(series)}.`
          : undefined
      }
      headline={
        <div className="flex flex-col gap-1.5">
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-crm-figure text-text-primary tabular-nums">{paying}</span>
            {mrr !== null ? (
              <span className="text-body-medium text-text-secondary tabular-nums">
                {formatMoney(mrr.amount, mrr.currency)} a month
              </span>
            ) : null}
          </p>
          {grace > 0 ? (
            <p className="text-body-regular text-text-secondary">{grace} in grace period</p>
          ) : null}
          {change ? (
            <p className={cx("text-body-regular", rising ? "text-accent-700" : "text-text-secondary")}>
              {change}
            </p>
          ) : null}
        </div>
      }
      valuesLabel={series ? payingCaption(series) : "Paying customers"}
      values={(series?.points ?? []).map((point) => ({ label: point.title, value: point.value }))}
    >
      {series ? <PayingChart points={series.points} /> : <Skeleton className="h-44 w-full rounded-2xl md:h-52" />}
    </ChartFrame>
  );
}

const FUNNEL_BAR: Record<string, string> = {
  signed_up: "bg-ink",
  trial: "bg-neutral-700",
  used: "bg-neutral-400",
  paid: "bg-accent-600",
};

function FunnelCard({ funnel, range, emptySentence }: { funnel: Funnel; range: GrowthRange; emptySentence: string }) {
  const pending = [
    funnel.pending > 0
      ? `${countPhrase(funnel.pending, "newer customer is", "newer customers are")} left out until their 21 days are up.`
      : null,
    funnel.undatedPaid > 0
      ? `${countPhrase(funnel.undatedPaid, "customer pays", "customers pay")} with no payment date, so not in Paid by day 21.`
      : null,
  ].filter(Boolean);

  return (
    <SurfaceCard title="From Sign-up to Paying" info={[funnelCaption(range), ...pending].join(" ")}>
      {funnel.customers === 0 ? (
        <p className="text-body-regular text-text-primary">{emptySentence}</p>
      ) : (
        <ul aria-label="Steps from sign-up to paying" className="flex flex-col gap-3">
          {funnel.steps.map((step, index) => (
            <li
              key={step.key}
              className="grid grid-cols-[7.5rem_minmax(0,1fr)_4.75rem] items-center gap-3 md:grid-cols-[9rem_minmax(0,1fr)_5rem]"
            >
              <span className="text-body-regular text-text-primary">{step.label}</span>
              <span aria-hidden className="h-7 rounded-lg">
                <span
                  className={cx("block h-full rounded-lg", FUNNEL_BAR[step.key])}
                  style={{ width: `${step.share}%` }}
                />
              </span>
              <span
                className={cx(
                  "text-right text-body-regular tabular-nums",
                  step.key === "paid" ? "text-accent-700" : "text-text-primary",
                )}
              >
                {index === 0 ? step.count : `${step.count} · ${step.share}%`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SurfaceCard>
  );
}

function ratio(count: number, total: number): string {
  return `${count} · ${shareOf(count, total)}%`;
}

function SourcesCard({
  customers,
  range,
  asOf,
  timeZone,
}: {
  customers: CustomerListItem[];
  range: GrowthRange;
  asOf: string;
  timeZone: string;
}) {
  const rows = signupSources(inRange(customers, asOf, range, timeZone));

  return (
    <SurfaceCard
      title="Where Sign-ups Come From"
      info="From the source field on each customer's profile. Unknown means none was recorded."
    >
      {rows.length === 0 ? (
        <p className="text-body-regular text-text-primary">No sign-ups in this range.</p>
      ) : (
        <table aria-label="Sign-ups by source" className={STACK.table}>
          <thead className={STACK.thead}>
            <tr>
              <th scope="col" className={cx(STACK.th, "text-left")}>Source</th>
              {["Sign-ups", "Trials started", "Active", "Paying"].map((label) => (
                <th key={label} scope="col" className={cx(STACK.th, "text-right")}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody className={STACK.tbody}>
            {rows.map((row) => (
              <tr key={row.source} className={STACK.tr}>
                <th scope="row" className={STACK.rowHeader}>{row.source}</th>
                <td data-label="Sign-ups" className={STACK.td}>{row.signups}</td>
                <td data-label="Trials started" className={STACK.td}>{ratio(row.trials, row.signups)}</td>
                <td data-label="Active" className={STACK.td}>{ratio(row.active, row.signups)}</td>
                <td data-label="Paying" className={cx(STACK.td, row.paying > 0 && "text-accent-700")}>
                  {ratio(row.paying, row.signups)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </SurfaceCard>
  );
}

// ---------- below the four cards ----------

function BreakdownCard({
  title,
  rows,
  total,
}: {
  title: string;
  rows: ReadonlyArray<{ key: string; label: string; count: number; paying?: boolean }>;
  total: number;
}) {
  return (
    <SurfaceCard title={title}>
      <ul className="flex flex-col">
        {rows.map((row) => {
          const share = shareOf(row.count, total);
          return (
            <li key={row.key} className="flex flex-col gap-1.5 border-t border-hairline py-3 first:border-t-0">
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 text-body-regular text-text-primary">{row.label}</span>
                <span className="shrink-0 text-body-regular text-text-secondary tabular-nums">
                  {row.count} · {share}%
                </span>
              </div>
              <span aria-hidden className="h-1.5 w-full overflow-hidden rounded-full bg-tray">
                <span
                  className={cx("block h-full rounded-full", row.paying ? "bg-accent-600" : "bg-ink")}
                  style={{ width: `${share}%` }}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </SurfaceCard>
  );
}

function TotalsRow({ stats, active }: { stats: CustomerStats; active: number | "Not tracked" }) {
  return (
    <section aria-labelledby="growth-totals" className="flex flex-col gap-4">
      <SectionHeader id="growth-totals" title="Totals" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Accounts" value={stats.accounts} />
        <StatCard label="Paying" value={stats.commercial.paying} />
        <StatCard label="On Trial" value={stats.commercial.trial} />
        <StatCard label="Lapsed" value={stats.commercial.lapsed} />
        <StatCard
          label="Active"
          value={active}
          info="Customers whose last activity in the product is recent. Not tracked when no activity source is configured."
        />
      </div>
    </section>
  );
}

function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("grid min-w-0 gap-4 lg:gap-5", className)}>{children}</div>;
}

export function GrowthPage() {
  usePageTitle("Growth");
  // The unfiltered query: the same key Customers uses when nothing is
  // filtered, so the two screens share one cached response.
  const customers = useCustomers(DEFAULT_CUSTOMER_QUERY);
  const history = useGrowthHistory();
  const revenue = useRevenueStatus();
  const timeZone = useTimeZone();
  const isOffline = useOfflineBoundary(customers.error);

  // Local, not in the URL: nothing links to a range, and Back should leave
  // Growth rather than flip its charts.
  const [range, setRange] = useState<GrowthRange>("12w");

  const data = customers.data;

  return (
    <AppShell>
      {customers.isPending && !isOffline ? <LoadingState label="Loading Growth" /> : null}

      {customers.isError && !isOffline ? (
        <ErrorState
          title="Growth could not be loaded"
          description={errorMessage(customers.error, "Try again in a moment.")}
          onRetry={() => void customers.refetch()}
          retrying={customers.isFetching}
        />
      ) : null}

      {data && !isOffline ? (
        <GrowthContent
          customers={data.customers}
          asOf={data.asOf}
          range={range}
          onRangeChange={setRange}
          // A failed history read falls back to the cumulative series rather
          // than blocking the page: the customer list is what matters.
          historyDays={history.isPending ? null : (history.data?.days ?? [])}
          mrr={
            revenue.data?.revenue
              ? { amount: revenue.data.revenue.mrrAmount, currency: revenue.data.revenue.currency }
              : null
          }
          timeZone={timeZone}
        />
      ) : null}
    </AppShell>
  );
}

function GrowthContent({
  customers,
  asOf,
  range,
  onRangeChange,
  historyDays,
  mrr,
  timeZone,
}: {
  customers: CustomerListItem[];
  asOf: string;
  range: GrowthRange;
  onRangeChange: (range: GrowthRange) => void;
  historyDays: Parameters<typeof payingSeries>[0] | null;
  mrr: { amount: number; currency: string } | null;
  timeZone: string;
}) {
  const stats = summarize(customers);
  const activity = activitySeries(customers, asOf, range, timeZone);
  const funnel = signupFunnel(customers, asOf, range, timeZone);
  const headline = growthHeadline(stats.commercial.paying, funnel, range);
  const paying = historyDays === null ? null : payingSeries(historyDays, customers, asOf, range, activity, timeZone);
  const recency = activityRecency(customers, asOf);

  return (
    <div className="flex flex-col gap-8 md:gap-10">
      <PageHeadline
        eyebrow="Growth"
        answer={headline.answer}
        secondary={headline.secondary}
        aside={
          <SegmentedFilter label="Range" options={RANGE_OPTIONS} value={range} onChange={onRangeChange} />
        }
      />

      <div className="flex flex-col gap-4 lg:gap-5">
        <Row className="lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
          <ActivityCard series={activity} />
          <PayingCard
            paying={stats.commercial.paying}
            grace={stats.commercial.grace_period}
            mrr={mrr}
            series={paying}
          />
        </Row>
        <Row className="lg:grid-cols-2">
          <FunnelCard funnel={funnel} range={range} emptySentence={headline.secondary} />
          <SourcesCard customers={customers} range={range} asOf={asOf} timeZone={timeZone} />
        </Row>
      </div>

      <div className="flex flex-col gap-4 lg:gap-5">
        <Row className="lg:grid-cols-3">
          <ChartFrame
            title={<span className="text-crm-section-sm text-text-primary">Product Activity</span>}
            info="Customers, by days since they last did anything in the product."
            valuesLabel="Customers by days since their last activity"
            values={recency.map((bucket) => ({
              label: bucket.title,
              value: countPhrase(bucket.count, "customer", "customers"),
            }))}
          >
            <RecencyChart buckets={recency} />
          </ChartFrame>
          <BreakdownCard
            title="Commercial State"
            total={stats.accounts}
            rows={COMMERCIAL_ORDER.map((state) => ({
              key: state,
              label: COMMERCIAL_LABELS[state],
              count: stats.commercial[state],
              paying: state === "paying",
            }))}
          />
          <BreakdownCard
            title="Product Health"
            total={stats.accounts}
            rows={[
              ...HEALTH_ORDER.map((health) => ({
                key: health,
                label: HEALTH_LABELS[health],
                count: stats.health[health],
              })),
              ...(stats.healthUnknown > 0
                ? [{ key: "unknown", label: "Not tracked", count: stats.healthUnknown }]
                : []),
            ]}
          />
        </Row>
        <TotalsRow stats={stats} active={activeTotal(stats, historyDays?.at(-1) ?? null)} />
      </div>
    </div>
  );
}

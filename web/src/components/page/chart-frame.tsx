/**
 * The frame every chart sits in, and the rules every time series keeps:
 *
 * 1. **Complete periods only.** A weekly chart ends at last week, a daily one
 *    at yesterday (in the CRM's time zone). Pass only complete buckets; state the one under
 *    way as text in `inProgress` ("This week so far: 5 sign-ups"), never as a
 *    bar or a point. `completePeriodsOnly` drops a trailing bucket that has
 *    not ended.
 * 2. **A visually hidden list of every value** follows the chart (`values`),
 *    because a tooltip shows one bucket to a pointer and nothing to anyone
 *    else. Required, not optional.
 * 3. **No mount animation.** Spread `NO_ANIMATION` on every Recharts series
 *    (`<Bar {...NO_ANIMATION} />`); Recharts tweens for 1.5s by default.
 * 4. **Colours from `CHART_COLORS`.** Ink marks; green is spent on first
 *    paid activations (growth) and nothing else.
 *
 *   <ChartFrame
 *     title="Sign-ups and Subscriptions"
 *     legend={[{ label: "Sign-ups", color: CHART_COLORS.ink }, …]}
 *     inProgress={<>This week so far: 5 sign-ups, 1 subscription.</>}
 *     valuesLabel="Sign-ups per week"
 *     values={weeks.map((w) => ({ label: w.title, value: `${w.signups} sign-ups` }))}
 *   >
 *     <ChartContainer …><BarChart …><Bar {...NO_ANIMATION} … /></BarChart></ChartContainer>
 *   </ChartFrame>
 *
 * The frame is a SurfaceCard-shaped `<figure>`; pass `bare` to drop the card
 * when the chart already sits inside one.
 */

import type { ReactNode } from "react";

import { EventPill } from "@/components/page/event-pill";
import { InfoTip } from "@/components/page/info-tip";
import { cx } from "@/utils/cx";

export const CHART_COLORS = {
  ink: "var(--color-ink)",
  /** First paid activations, paying customers: growth. */
  paid: "var(--color-accent-600)",
  paidTint: "var(--color-accent-50)",
  /** Muted ink for a secondary series that is not growth. */
  inkMuted: "var(--color-neutral-400)",
  track: "var(--color-chart-track)",
  grid: "var(--color-hairline)",
  axis: "var(--color-text-tertiary)",
} as const;

/** Spread on every Recharts series: no mount tween. */
export const NO_ANIMATION = { isAnimationActive: false } as const;

/**
 * Drop trailing buckets that have not ended yet. `endsAt` is the bucket's
 * exclusive end (ISO); `now` is the instant the data was read (`asOf`), never
 * the browser clock, so a chart and the sentence above it agree.
 */
export function completePeriodsOnly<T extends { endsAt: string }>(
  buckets: readonly T[],
  now: string,
): T[] {
  const cutoff = Date.parse(now);
  return buckets.filter((bucket) => Date.parse(bucket.endsAt) <= cutoff);
}

export type ChartValue = { label: string; value: ReactNode };

export function ChartFrame({
  title,
  info,
  caption,
  legend,
  headline,
  inProgress,
  inProgressLabel = "This week so far",
  values,
  valuesLabel,
  children,
  bare = false,
  className,
}: {
  /** Title Case: "Paying Customers". */
  title: ReactNode;
  /** A caveat behind an info icon beside the title, one or two short sentences. */
  info?: ReactNode;
  /** One quiet line under the title ("Owners who signed up in the last 12 weeks"). */
  caption?: ReactNode;
  legend?: ReadonlyArray<{ label: string; color: string }>;
  /** A big figure under the title, e.g. the period's total. */
  headline?: ReactNode;
  /** The period under way, in words. Shown under the chart, never drawn. */
  inProgress?: ReactNode;
  inProgressLabel?: string;
  /** Every plotted value, for the visually hidden list. */
  values: readonly ChartValue[];
  /** Names the hidden list, e.g. "Sign-ups per complete week". */
  valuesLabel: string;
  children: ReactNode;
  bare?: boolean;
  className?: string;
}) {
  return (
    <figure
      className={cx(
        "m-0 flex min-w-0 flex-col gap-4",
        !bare && "rounded-3xl border border-hairline bg-background-primary-default p-5 md:p-6",
        className,
      )}
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-1 text-body-medium text-text-secondary">
            <span className="min-w-0">{title}</span>
            {info ? (
              <InfoTip label={typeof title === "string" ? `About ${title}` : "About this chart"}>{info}</InfoTip>
            ) : null}
          </div>
          {legend && legend.length > 0 ? (
            <ul className="flex flex-wrap items-center gap-4" aria-hidden>
              {legend.map((item) => (
                <li
                  key={item.label}
                  className="flex items-center gap-1.5 text-caption-1-regular text-text-secondary"
                >
                  <span
                    className="size-2 rounded-xs"
                    style={{ backgroundColor: item.color }}
                  />
                  {item.label}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        {caption ? (
          <p className="text-body-regular text-text-secondary">{caption}</p>
        ) : null}
        {headline ? <div className="mt-1">{headline}</div> : null}
      </div>

      <div className="min-w-0">{children}</div>

      {inProgress ? (
        <p className="flex flex-wrap items-center gap-2 border-t border-hairline pt-4 text-body-regular text-text-secondary">
          <EventPill tone="neutral">{inProgressLabel}</EventPill>
          <span>{inProgress}</span>
        </p>
      ) : null}

      <figcaption className="sr-only">
        <span>{valuesLabel}</span>
        <ul>
          {values.map((value) => (
            <li key={value.label}>
              {value.label}: {value.value}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

/**
 * One figure on a white card: label and period caption on top, the big number,
 * a sub line, and an optional sparkline at the bottom right (Home).
 *
 *   <StatCard
 *     label="New Sign-ups"
 *     period="7 days"
 *     value={14}
 *     sub="+4 on last week"
 *     subTone="positive"
 *     sparkline={{ label: "Sign-ups per day", points }}
 *   />
 *
 * Only print a delta the data can support: between two periods of
 * dated facts (sign-ups, first paid activations), or between two recorded
 * values of a total (`delta`, against a daily record).
 * `subTone="positive"` is green and means growth; use it for a rise in
 * sign-ups or subscriptions only. `warning` and `danger` are for a problem
 * the sub line names.
 */

import type { ReactNode } from "react";

import { InfoTip } from "@/components/page/info-tip";
import { Sparkline } from "@/components/page/sparkline";
import { cx } from "@/utils/cx";

export type StatSubTone = "neutral" | "positive" | "warning" | "danger";

const SUB_TONES: Record<StatSubTone, string> = {
  neutral: "text-text-secondary",
  positive: "text-accent-600",
  warning: "text-warning-text",
  danger: "text-danger-text",
};

export function StatCard({
  label,
  period,
  value,
  delta,
  sub,
  subTone = "neutral",
  sparkline,
  info,
  className,
}: {
  /** Title Case: "New Sign-ups", "Monthly Revenue". */
  label: string;
  /** Tertiary caption top right: "7 days", "today", "next 7 days". */
  period?: string;
  value: ReactNode;
  /**
   * A short change beside the figure ("+£19"), with what it is measured
   * against in `label` ("since 22 Aug"), which is printed on desktop and
   * read out everywhere.
   */
  delta?: { text: string; label: string; tone: StatSubTone };
  /** A caveat behind an info icon beside the label (`InfoTip`). */
  info?: ReactNode;
  /** One short line, a few words. */
  sub?: ReactNode;
  subTone?: StatSubTone;
  sparkline?: {
    label: string;
    points: ReadonlyArray<{ label: string; value: number }>;
    tone?: "ink" | "positive";
  };
  className?: string;
}) {
  return (
    <section
      aria-label={label}
      className={cx(
        "flex min-w-0 flex-col gap-3 rounded-3xl border border-hairline bg-background-primary-default p-5",
        className,
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1 text-body-medium text-text-secondary">
          <span className="min-w-0 truncate">{label}</span>
          {info ? <InfoTip label={`About ${label}`}>{info}</InfoTip> : null}
        </h3>
        {period ? (
          <span className="shrink-0 text-caption-1-regular text-text-tertiary max-md:hidden">
            {period}
          </span>
        ) : null}
      </div>
      <div className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="flex flex-wrap items-baseline gap-x-2 text-crm-figure text-text-primary tabular-nums">
            <span>{value}</span>
            {delta ? (
              <span className={cx("text-body-medium", SUB_TONES[delta.tone])}>
                {delta.text}
                <span className="sr-only md:not-sr-only"> {delta.label}</span>
              </span>
            ) : null}
          </p>
          {sub ? (
            <p className={cx("text-body-regular", SUB_TONES[subTone])}>{sub}</p>
          ) : null}
        </div>
        {sparkline ? (
          <Sparkline
            label={sparkline.label}
            points={sparkline.points}
            tone={sparkline.tone}
            className="max-md:hidden"
          />
        ) : null}
      </div>
    </section>
  );
}

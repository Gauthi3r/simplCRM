/**
 * "Running by itself": one line per source and automation (`running.ts`).
 * Plain rows, not links: the details live on Settings.
 */

import { HairlineList, ListRow, SurfaceCard, ToneDot } from "@/components/page";
import { cx } from "@/utils/cx";

import { runningSummary, toneFor, type RunningLine, type RunningState } from "./running";

/** Spoken beside the dot, since colour alone never carries the state. */
const STATE_WORD: Record<RunningState, string> = {
  healthy: "Healthy",
  pending: "Not due yet",
  warning: "Needs a look",
  danger: "Failed",
  unknown: "Unknown",
  loading: "Checking",
};

export function RunningCard({ lines }: { lines: readonly RunningLine[] }) {
  const summary = runningSummary(lines);

  return (
    <SurfaceCard
      title="Running by Itself"
      aside={
        summary === null ? undefined : (
          <span
            className={cx(
              "text-body-regular",
              summary === "All healthy" ? "text-accent-600" : "text-text-secondary",
            )}
          >
            {summary}
          </span>
        )
      }
    >
      <HairlineList aria-label="Running by Itself" className="[&>li:last-child]:border-b-0">
        {lines.map((line) => (
          <ListRow
            key={line.key}
            leading={<ToneDot tone={toneFor(line.state)} label={STATE_WORD[line.state]} />}
            title={line.label}
            subtitle={line.detail}
            wrap
          />
        ))}
      </HairlineList>
    </SurfaceCard>
  );
}

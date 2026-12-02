/**
 * A small trend line for a stat card: complete periods only, ending at
 * yesterday for a daily series. Pass only complete points; there is
 * no "today so far" point to draw.
 *
 * Plain SVG rather than Recharts: 88×28px, no axes, no tooltip, no animation.
 * The values are repeated in a visually hidden list, as on every chart.
 *
 *   <Sparkline label="Sign-ups per day, last 7 complete days"
 *     points={days.map((d) => ({ label: d.title, value: d.count }))} />
 *
 * `tone="positive"` draws in green (growth: new subscriptions);
 * the default is ink.
 */

import { CHART_COLORS } from "@/components/page/chart-frame";
import { cx } from "@/utils/cx";

const WIDTH = 88;
const HEIGHT = 28;
const PAD = 3;

export function Sparkline({
  points,
  label,
  tone = "ink",
  className,
}: {
  points: ReadonlyArray<{ label: string; value: number }>;
  /** Names the hidden list of values. */
  label: string;
  tone?: "ink" | "positive";
  className?: string;
}) {
  if (points.length < 2) return null;

  const values = points.map((point) => point.value);
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const step = (WIDTH - PAD * 2) / (points.length - 1);
  const coords = values.map((value, index) => ({
    x: PAD + index * step,
    // A flat series sits on the middle line rather than the floor.
    y: max === min ? HEIGHT / 2 : HEIGHT - PAD - ((value - min) / span) * (HEIGHT - PAD * 2),
  }));
  const last = coords.at(-1);
  const color = tone === "positive" ? CHART_COLORS.paid : CHART_COLORS.ink;

  return (
    <figure className={cx("m-0 shrink-0", className)}>
      <svg
        width={WIDTH}
        height={HEIGHT}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        aria-hidden
        className="overflow-visible"
      >
        <polyline
          points={coords.map((c) => `${c.x},${c.y}`).join(" ")}
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {last ? <circle cx={last.x} cy={last.y} r={2.5} fill={color} /> : null}
      </svg>
      <figcaption className="sr-only">
        <span>{label}</span>
        <ul>
          {points.map((point) => (
            <li key={point.label}>
              {point.label}: {point.value}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

/**
 * The Recharts plots on Growth. Each one is drawn inside a `ChartFrame` by
 * the page, which carries the title, the "so far" line and the visually
 * hidden list of values; these components are only the plot.
 *
 * Colour: ink for every mark, green (`CHART_COLORS.paid`) for first paid
 * activations and paying customers and nothing else. Mount animation off
 * (`NO_ANIMATION`). Heights fixed per breakpoint rather than an aspect ratio,
 * so a phone gets a readable plot and a desk does not get a poster; the
 * container is full width and Recharts measures it, so nothing scrolls.
 */

import { useId } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { CHART_COLORS, NO_ANIMATION } from "@/components/page";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/kit/chart";
import type { ActivityBucket, PayingPoint } from "@/features/growth/growth-model";
import type { RecencyBucket } from "@/features/growth/recency";

const ACTIVITY_CONFIG = {
  signups: { label: "Sign-ups", color: CHART_COLORS.ink },
  subscriptions: { label: "Subscriptions", color: CHART_COLORS.paid },
} satisfies ChartConfig;

const PAYING_CONFIG = {
  value: { label: "Paying", color: CHART_COLORS.paid },
} satisfies ChartConfig;

const RECENCY_CONFIG = {
  count: { label: "Customers", color: CHART_COLORS.ink },
} satisfies ChartConfig;

/** Never a flat axis: an empty window still shows a 0 to 1 scale. */
const COUNT_DOMAIN: [number, (dataMax: number) => number] = [0, (dataMax) => Math.max(dataMax, 1)];

const GRID = { vertical: false, stroke: CHART_COLORS.grid, strokeDasharray: "3 4" } as const;

/** The tooltip's title is the bucket's long form, carried on the data row. */
function titleOfFirst(_label: unknown, payload: ReadonlyArray<{ payload?: unknown }>): string {
  const row = payload[0]?.payload;
  if (typeof row === "object" && row !== null && "title" in row) {
    const title = (row as { title?: unknown }).title;
    return typeof title === "string" ? title : "";
  }
  return "";
}

export function ActivityChart({ buckets }: { buckets: readonly ActivityBucket[] }) {
  return (
    <ChartContainer config={ACTIVITY_CONFIG} className="aspect-auto h-52 w-full md:h-64">
      <BarChart data={[...buckets]} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} barGap={3}>
        <CartesianGrid {...GRID} />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          interval="preserveStartEnd"
          minTickGap={28}
        />
        <YAxis width={24} tickLine={false} axisLine={false} allowDecimals={false} tickCount={3} domain={COUNT_DOMAIN} />
        <ChartTooltip
          cursor={{ fill: "var(--color-tray)" }}
          content={<ChartTooltipContent labelFormatter={titleOfFirst} />}
        />
        <Bar dataKey="signups" fill="var(--color-signups)" radius={[4, 4, 0, 0]} maxBarSize={22} {...NO_ANIMATION} />
        <Bar
          dataKey="subscriptions"
          fill="var(--color-subscriptions)"
          radius={[4, 4, 0, 0]}
          maxBarSize={22}
          {...NO_ANIMATION}
        />
      </BarChart>
    </ChartContainer>
  );
}

export function PayingChart({ points }: { points: readonly PayingPoint[] }) {
  // Gradient ids are document-global.
  const gradientId = `paying-fill-${useId().replace(/:/g, "")}`;

  return (
    <ChartContainer config={PAYING_CONFIG} className="aspect-auto h-44 w-full md:h-52">
      <AreaChart data={[...points]} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-value)" stopOpacity={0.16} />
            <stop offset="100%" stopColor="var(--color-value)" stopOpacity={0.04} />
          </linearGradient>
        </defs>
        <CartesianGrid {...GRID} />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          interval="preserveStartEnd"
          minTickGap={32}
        />
        <YAxis width={28} tickLine={false} axisLine={false} allowDecimals={false} tickCount={3} domain={COUNT_DOMAIN} />
        <ChartTooltip
          cursor={{ stroke: CHART_COLORS.grid, strokeWidth: 1 }}
          content={<ChartTooltipContent indicator="line" labelFormatter={titleOfFirst} />}
        />
        <Area
          dataKey="value"
          type="linear"
          stroke="var(--color-value)"
          strokeWidth={2}
          fill={`url(#${gradientId})`}
          dot={false}
          activeDot={{ r: 4, strokeWidth: 0 }}
          {...NO_ANIMATION}
        />
      </AreaChart>
    </ChartContainer>
  );
}

export function RecencyChart({ buckets }: { buckets: readonly RecencyBucket[] }) {
  return (
    <ChartContainer config={RECENCY_CONFIG} className="aspect-auto h-44 w-full md:h-52">
      <BarChart data={[...buckets]} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} barCategoryGap="28%">
        <CartesianGrid {...GRID} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={10} interval={0} />
        <YAxis width={24} tickLine={false} axisLine={false} allowDecimals={false} tickCount={3} domain={COUNT_DOMAIN} />
        <ChartTooltip
          cursor={{ fill: "var(--color-tray)" }}
          content={<ChartTooltipContent hideIndicator labelFormatter={titleOfFirst} />}
        />
        <Bar dataKey="count" fill="var(--color-count)" radius={[4, 4, 0, 0]} maxBarSize={40} {...NO_ANIMATION} />
      </BarChart>
    </ChartContainer>
  );
}

/**
 * Shared page primitives every screen builds from. Import from
 * here: `import { PageHeadline, StatCard } from "@/components/page";`.
 *
 * | Primitive | Use |
 * |---|---|
 * | `PageContainer` | The 1120px content width (the shell already applies it) |
 * | `PageHeadline`, `countPhrase` | The sentence a page opens with, true at zero |
 * | `StatCard` | Label, period, big number, sub line, optional sparkline |
 * | `Sparkline` | Tiny complete-periods trend line with its hidden values |
 * | `SectionHeader` | A section title with a quiet fact or one control |
 * | `SurfaceCard`, `TrayCard`, `TrayItem` | White hairline card; grey tray for things to act on |
 * | `HairlineList`, `ListRow` | On-page list, fixed-width slots |
 * | `EventPill` | Event, state or fact pill in the brand tones |
 * | `ToneDot` | Health dot: healthy, warning, danger, neutral |
 * | `SegmentedFilter` | One-of-several filter on BoardUI's SegmentedControl |
 * | `InfoTip` | Info icon whose tooltip carries a caveat (hover, focus, tap) |
 * | `LoadingState`, `EmptyState`, `ErrorState` | The three non-data states |
 * | `ChartFrame`, `CHART_COLORS`, `NO_ANIMATION`, `completePeriodsOnly` | Charts and their rules |
 *
 * Buttons, inputs, switches, selects, tabs, tooltips, avatars and menus come
 * straight from BoardUI in `components/base/` (and `components/kit/menu`).
 */

export { PageContainer, PAGE_CONTAINER_CLASS } from "./page-container";
export { PageHeadline, countPhrase } from "./page-headline";
export { StatCard, type StatSubTone } from "./stat-card";
export { Sparkline } from "./sparkline";
export { SectionHeader } from "./section-header";
export { SurfaceCard, TrayCard, TrayItem } from "./cards";
export { HairlineList, ListRow } from "./list-row";
export { EventPill, type PillTone } from "./event-pill";
export { ToneDot, type Tone } from "./tone-dot";
export { SegmentedFilter } from "./segmented-filter";
export { InfoTip } from "./info-tip";
export { LoadingState, EmptyState, ErrorState } from "./states";
export {
  ChartFrame,
  CHART_COLORS,
  NO_ANIMATION,
  completePeriodsOnly,
  type ChartValue,
} from "./chart-frame";

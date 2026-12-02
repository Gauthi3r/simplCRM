/**
 * A section's title row: the title on the left, and on the right either a
 * quiet fact ("4", "Weekdays, 08:00 to 18:00", "All healthy") or one control
 * (a SegmentedFilter, a link).
 *
 *   <SectionHeader title="Latest" aside={<SegmentedFilter … />} />
 *   <SectionHeader title="Needs You" size="sm" aside="4" />
 *   <SectionHeader title="Paying Customers" info="For accounts still on the books." />
 *
 * `size="lg"` is 20/28 (page sections), `"sm"` is 16/24 (inside a card).
 * `as` sets the heading level; it defaults to h2, the level under the
 * page's PageHeadline.
 */

import type { ReactNode } from "react";

import { InfoTip } from "@/components/page/info-tip";
import { cx } from "@/utils/cx";

export function SectionHeader({
  title,
  info,
  aside,
  size = "lg",
  as: Heading = "h2",
  id,
  className,
}: {
  /** Title Case: "Running by Itself", "Where Sign-ups Come From". */
  title: ReactNode;
  /** A caveat behind an info icon beside the title (`InfoTip`), one or two short sentences. */
  info?: ReactNode;
  aside?: ReactNode;
  size?: "lg" | "sm";
  as?: "h2" | "h3";
  id?: string;
  className?: string;
}) {
  return (
    <div className={cx("flex min-h-9 items-center justify-between gap-3", className)}>
      <div className="flex min-w-0 items-center gap-1.5">
        <Heading
          id={id}
          className={cx(
            "min-w-0 truncate text-text-primary",
            size === "lg" ? "text-crm-section" : "text-crm-section-sm",
          )}
        >
          {title}
        </Heading>
        {info ? (
          <InfoTip label={typeof title === "string" ? `About ${title}` : "About this section"}>{info}</InfoTip>
        ) : null}
      </div>
      {aside !== undefined && aside !== null ? (
        typeof aside === "string" || typeof aside === "number" ? (
          <span className="shrink-0 text-body-regular text-text-secondary">
            {aside}
          </span>
        ) : (
          <div className="shrink-0">{aside}</div>
        )
      ) : null}
    </div>
  );
}

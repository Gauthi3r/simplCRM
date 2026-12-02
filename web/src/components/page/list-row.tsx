/**
 * A list that lives on the page, rows split by hairlines, every column in a
 * fixed-width slot so values line up down the list however long a name is.
 *
 *   <HairlineList aria-label="Latest">
 *     <ListRow
 *       href={routes.customer(id)}
 *       leading={<Avatar size="xl" color="tray" initials="TR" />}
 *       title="Tom Reilly"
 *       subtitle="Harbour Fish Bar, Whitby"
 *       pill={<EventPill>Signed up</EventPill>}
 *       context="Android · organic"
 *       meta="07:15"
 *       phoneSubtitle="Signed up · Android"
 *     />
 *   </HairlineList>
 *
 * Slots, left to right: `leading` (40px), the title block (takes the rest),
 * `pill` (`pillWidth`, 10.5rem), `context` (`contextWidth`, 9rem), `meta`
 * (4.5rem, right-aligned). Below 768px the pill and context slots are hidden
 * and `phoneSubtitle`, when given, replaces the subtitle, so a phone row
 * carries the same facts in two lines.
 *
 * A row with `href` is one link (wouter); with `onPress` it is one button;
 * with neither it is static. Rows are at least 64px tall. `wrap` lets the
 * title and subtitle wrap instead of truncating, for a row whose subtitle is
 * a reason that must be read whole (Home's "Running by itself").
 */

import type { ReactNode } from "react";
import { Link } from "wouter";

import { cx } from "@/utils/cx";

export function HairlineList({
  children,
  className,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: {
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <ul
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={cx(
        "flex flex-col border-t border-hairline [&>li]:border-b [&>li]:border-hairline",
        className,
      )}
    >
      {children}
    </ul>
  );
}

export function ListRow({
  leading,
  title,
  subtitle,
  phoneSubtitle,
  pill,
  context,
  meta,
  href,
  onPress,
  pillWidth = "w-[10.5rem]",
  contextWidth = "w-36",
  wrap = false,
  className,
}: {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  phoneSubtitle?: ReactNode;
  pill?: ReactNode;
  context?: ReactNode;
  meta?: ReactNode;
  href?: string;
  onPress?: () => void;
  /** Tailwind width class for the pill slot. */
  pillWidth?: string;
  /** Tailwind width class for the context slot. */
  contextWidth?: string;
  /** Wrap the title and subtitle rather than truncate them. */
  wrap?: boolean;
  className?: string;
}) {
  const body = (
    <>
      {leading ? <span className="flex w-10 shrink-0 justify-center">{leading}</span> : null}

      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cx(wrap ? "text-pretty" : "truncate", "text-body-medium text-text-primary")}>
          {title}
        </span>
        {subtitle ? (
          <span
            className={cx(
              wrap ? "text-pretty" : "truncate",
              "text-body-regular text-text-secondary",
              phoneSubtitle ? "max-md:hidden" : undefined,
            )}
          >
            {subtitle}
          </span>
        ) : null}
        {phoneSubtitle ? (
          <span className="truncate text-body-regular text-text-secondary md:hidden">
            {phoneSubtitle}
          </span>
        ) : null}
      </span>

      {pill !== undefined ? (
        <span className={cx("flex shrink-0 max-md:hidden", pillWidth)}>{pill}</span>
      ) : null}
      {context !== undefined ? (
        <span
          className={cx(
            "shrink-0 truncate text-body-regular text-text-secondary max-md:hidden",
            contextWidth,
          )}
        >
          {context}
        </span>
      ) : null}
      {meta !== undefined ? (
        <span className="w-[4.5rem] shrink-0 text-right text-body-regular text-text-tertiary tabular-nums">
          {meta}
        </span>
      ) : null}
    </>
  );

  const rowClass = cx(
    "flex min-h-16 w-full items-center gap-3 py-3 text-left md:gap-4",
    className,
  );
  const interactive = cx(
    rowClass,
    "-mx-2 w-[calc(100%+1rem)] rounded-xl px-2 outline-none transition-colors",
    "hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring",
  );

  return (
    <li>
      {href ? (
        <Link href={href} className={interactive}>
          {body}
        </Link>
      ) : onPress ? (
        <button type="button" onClick={onPress} className={cx(interactive, "cursor-pointer")}>
          {body}
        </button>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
    </li>
  );
}

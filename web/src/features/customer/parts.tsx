/**
 * The small pieces every section of the customer screen is made of, so the
 * sections read as one page: a titled section with an optional count and one
 * action, an on-page list split by hairlines (never a card per row), a
 * label-and-value fact list, and the error line a sheet moves focus to.
 */

import type { ReactNode, Ref } from "react";

import { hintTextClassName } from "@/components/base/input/hint-text";
import { SectionHeader } from "@/components/page";
import { cx } from "@/utils/cx";

/**
 * A section of the customer screen. `label` names the region for assistive
 * technology (and the tests); `count`, when given, sits beside the title in
 * tertiary grey.
 */
export function DetailSection({
  label,
  title,
  count,
  action,
  children,
  className,
}: {
  label: string;
  title: ReactNode;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={label} className={cx("flex flex-col gap-3", className)}>
      <SectionHeader
        size="sm"
        title={
          count === undefined ? (
            title
          ) : (
            <>
              {title} <span className="text-text-tertiary tabular-nums">{count}</span>
            </>
          )
        }
        aside={action}
      />
      {children}
    </section>
  );
}

/** Rows on the page, split by hairlines. */
export function RecordList({
  children,
  "aria-label": ariaLabel,
}: {
  children: ReactNode;
  "aria-label"?: string;
}) {
  return (
    <ul
      aria-label={ariaLabel}
      className="flex flex-col border-t border-hairline [&>li]:border-b [&>li]:border-hairline"
    >
      {children}
    </ul>
  );
}

export function RecordItem({
  children,
  className,
  ...props
}: {
  children: ReactNode;
  className?: string;
  "aria-current"?: "step";
}) {
  return (
    <li {...props} className={cx("flex min-w-0 flex-col gap-1.5 py-3.5", className)}>
      {children}
    </li>
  );
}

/** The quiet line under a row's title: dates, sources, mailboxes. */
export function RecordMeta({ children }: { children: ReactNode }) {
  return (
    <p className="text-body-regular text-text-secondary tabular-nums break-words">
      {children}
    </p>
  );
}

/**
 * Label on the left, value on the right, a hairline between rows. Long
 * values wrap under
 * their own edge rather than pushing the label.
 */
export function FactList({
  facts,
  className,
}: {
  facts: ReadonlyArray<{ term: string; value: ReactNode }>;
  className?: string;
}) {
  return (
    <dl className={cx("flex flex-col", className)}>
      {facts.map((fact) => (
        <div
          key={fact.term}
          className="flex min-h-11 items-baseline justify-between gap-4 border-b border-hairline py-2.5 last:border-b-0"
        >
          <dt className="shrink-0 text-body-regular text-text-secondary">{fact.term}</dt>
          <dd className="min-w-0 text-right text-body-medium text-text-primary tabular-nums break-words">
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A form's error line. Focusable so a sheet can move focus to it: a
 * rejection the operator cannot see is a rejection they will retry blind.
 */
export function FormError({
  children,
  ref,
}: {
  children: ReactNode;
  ref?: Ref<HTMLParagraphElement>;
}) {
  return (
    <p ref={ref} tabIndex={-1} role="alert" className={cx(hintTextClassName(true), "outline-none")}>
      {children}
    </p>
  );
}

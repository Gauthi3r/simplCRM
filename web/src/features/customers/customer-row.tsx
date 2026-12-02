/**
 * One customer row. A list item, not a table cell.
 *
 * It lays out as columns once the list itself is 35rem wide, not the window:
 * name, standing, plan and last activity. At desk width it scans like a
 * table. Below that the columns stack, because a real `<table>` at 390px either
 * scrolls sideways or drops the columns that matter, and every value here is
 * worth reading.
 */

import { RiArrowRightSLine } from "@remixicon/react";
import type { ReactNode } from "react";
import { Link } from "wouter";

import { Avatar } from "@/components/base/avatar/avatar";
import { CommercialPill, HealthPill } from "@/features/customer/state-pills";
import { displayNameFor, EM_DASH, formatRelative, initialsFor } from "@/lib/format";
import { formatPlanShort } from "@/lib/money";
import type { CustomerListItem } from "@/lib/types";
import { cx } from "@/utils/cx";

/**
 * A labelled value in the stacked layout, a bare value in the column layout.
 *
 * The label is needed at narrow widths because there is no column header above
 * the stacked value.
 */
function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline gap-1.5 text-body-regular">
      <span className="text-text-tertiary @[35rem]/rows:sr-only">{label}</span>
      <span className="truncate text-text-secondary tabular-nums">{children}</span>
    </div>
  );
}

export function CustomerRow({
  customer,
  href,
  selected,
  now,
}: {
  customer: CustomerListItem;
  href: string;
  selected: boolean;
  now: string;
}) {
  const label = displayNameFor(customer.displayName, customer.currentEmail);

  return (
    <li>
      <Link
        href={href}
        aria-current={selected ? "true" : undefined}
        className={cx(
          "-mx-2 block rounded-xl px-2 py-3 outline-none transition-colors",
          "hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring",
          // The one open in the other pane sits on the tray grey.
          selected && "bg-tray hover:bg-tray",
        )}
      >
        {/*
          Columns once the *list* has room for them, not once the window does.

          This asked the viewport for a 1024px breakpoint once. At 1024px the
          customers screen is already two panes and this list is the narrower
          one, so the window crossing that width said nothing about whether the
          columns fit here. 35rem is where they genuinely fit, measured from
          the content rather than taken from the breakpoint scale.
        */}
        <div
          className={cx(
            "flex flex-col gap-2",
            "@[35rem]/rows:grid @[35rem]/rows:grid-cols-[minmax(0,3fr)_minmax(0,4fr)_5.5rem_6.5rem_auto] @[35rem]/rows:items-center @[35rem]/rows:gap-3 @[56rem]/rows:gap-4",
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <Avatar
              size="xl"
              color={customer.commercialState === "paying" ? "paying" : "tray"}
              initials={initialsFor(label)}
            />
            <h3 className="truncate text-body-medium text-text-primary">{label}</h3>
          </div>

          {/* Wraps when stacked, never in the column layout: a third pill
              dropping to a second line made one row taller than the rest and
              broke the scan down the list. Overflow is clipped rather than
              wrapped, and the full standing is on the customer's own screen. */}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 @[35rem]/rows:flex-nowrap @[35rem]/rows:overflow-hidden">
            <span className="shrink-0">
              <CommercialPill state={customer.commercialState} />
            </span>
            <span className="shrink-0">
              <HealthPill health={customer.productHealth} />
            </span>
          </div>

          <Cell label="Plan">{customer.plan ? formatPlanShort(customer.plan) : EM_DASH}</Cell>

          <Cell label="Last activity">{formatRelative(customer.lastActivityAt, now)}</Cell>

          <RiArrowRightSLine
            aria-hidden="true"
            className="hidden size-5 shrink-0 text-text-tertiary @[35rem]/rows:block"
          />
        </div>
      </Link>
    </li>
  );
}

/**
 * The list pane: search and filters on top, then the rows on the page split by
 * hairlines, and a no-results state that offers the way out rather than just
 * reporting the dead end.
 *
 * The controls, and with them the search box, render in every state including
 * empty and error. They once sat above an early return, so a search matching
 * nothing removed the field that had just been typed into, and the only way
 * back was the Clear filters button.
 *
 * Still a list and not a table. Each row lays out as columns once there is
 * room, so it reads like one at desk width, but every value stays on screen at
 * 390px instead of scrolling sideways (see `customer-row`).
 */

import type { ReactNode } from "react";

import { Button } from "@/components/base/buttons/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/page";
import { CustomerRow } from "@/features/customers/customer-row";
import { errorMessage } from "@/lib/errors";
import { routes } from "@/lib/routes";
import type { CustomerListItem } from "@/lib/types";

export function CustomerList({
  customers,
  now,
  controls,
  selectedId,
  isPending,
  error,
  onRetry,
  retrying,
  onClearFilters,
  hasFilters,
  searchSuffix = "",
}: {
  customers: CustomerListItem[];
  now: string;
  /** Search and filters, rendered above the list in every state. */
  controls?: ReactNode;
  selectedId: string | null;
  /**
   * The canonical list query, appended to every row link so opening a customer
   * and coming back does not silently discard the search, filters and sort.
   */
  searchSuffix?: string;
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  retrying: boolean;
  onClearFilters: () => void;
  hasFilters: boolean;
}) {
  function body() {
    if (isPending) {
      return <LoadingState label="Loading customers" rows={6} />;
    }

    if (error) {
      return (
        <ErrorState
          title="Could not load customers"
          description={errorMessage(error, "Customers could not be loaded.")}
          onRetry={onRetry}
          retrying={retrying}
        />
      );
    }

    if (customers.length === 0) {
      return hasFilters ? (
        <EmptyState
          title="No customers match"
          action={
            <Button variant="secondary" onClick={onClearFilters} className="max-md:h-11">
              Clear Filters
            </Button>
          }
        />
      ) : (
        <EmptyState title="No customers yet" />
      );
    }

    return (
      // `@container/rows` is the width `customer-row` measures. It used to
      // switch to its column layout on a viewport breakpoint, which is the
      // wrong question: this list spends most of its life as the left pane of
      // the two-pane customers screen, and that pane is a fraction of the
      // window.
      <ul
        aria-label="Customers"
        className="@container/rows flex flex-col border-t border-hairline [&>li]:border-b [&>li]:border-hairline"
      >
        {customers.map((customer) => (
          <CustomerRow
            key={customer.accountId}
            customer={customer}
            href={`${routes.customer(customer.accountId)}${searchSuffix}`}
            selected={customer.accountId === selectedId}
            now={now}
          />
        ))}
      </ul>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {controls}
      {body()}
    </div>
  );
}

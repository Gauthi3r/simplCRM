/**
 * Customers.
 *
 * The URL is the single source of truth for the list query. The visible search
 * box is local state so typing is never delayed, and after 200ms the debounce
 * writes the canonical `q` into the URL. Because the client query reads the URL
 * and nothing else, that write cannot fire a second, earlier request.
 *
 * At 900px and above the same two routes render one two-pane grid, so a direct
 * customer link opens with the list beside it and Back still means Back.
 *
 * The page opens with a sentence built from the list it is showing
 * (`headline.ts`), above both panes, in every state: loading and failure say
 * so in the same place.
 */

import { useEffect, useMemo, useState } from "react";
import { useLocation, useRoute, useSearch } from "wouter";

import { AppShell, useIsDesktop } from "@/components/app-shell";
import { PageHeadline } from "@/components/page";
import { CustomerDetail } from "@/features/customer/customer-page";
import { CustomerControls } from "@/features/customers/customer-controls";
import { CustomerList } from "@/features/customers/customer-list";
import { customersHeadline } from "@/features/customers/headline";
import { useCustomers } from "@/features/customers/use-customers";
import { useOfflineBoundary } from "@/features/system/offline-page";
import { buildCustomerSearch, parseCustomerQuery, routes } from "@/lib/routes";
import type { CustomerQuery } from "@/lib/types";
import { usePageTitle } from "@/lib/use-page-title";

const SEARCH_DEBOUNCE_MS = 200;

export function CustomersPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const isDesktop = useIsDesktop();
  const [match, params] = useRoute<{ accountId: string }>(
    "/customers/:accountId",
  );
  const selectedId = match ? (params?.accountId ?? null) : null;
  usePageTitle("Customers", selectedId === null);

  const query = useMemo(() => parseCustomerQuery(search), [search]);
  const canonicalSearch = buildCustomerSearch(query);

  const [inputValue, setInputValue] = useState(query.query);

  /**
   * The last value this input pushed into the URL.
   *
   * Without it the sync below fights the typist: the debounce can fire
   * mid-word, and following our own write back into the box rewinds every
   * character typed since the timer started. State rather than a ref, because
   * render reads it.
   */
  const [lastWritten, setLastWritten] = useState<string | null>(null);

  // Adjust state during render rather than in an effect: when `q` changes from
  // outside this input (Clear filters, a shared link, Back), the box has to
  // follow it without a second render pass.
  const [syncedQuery, setSyncedQuery] = useState(query.query);
  if (syncedQuery !== query.query) {
    setSyncedQuery(query.query);

    if (query.query !== lastWritten) {
      setInputValue(query.query);
    }
  }

  /**
   * Commit the typed value to the URL once typing settles.
   *
   * `replace` rather than push: a search box should not leave one history entry
   * per keystroke for Back to walk through. Filter and sort changes below do
   * push, so Back still undoes those.
   */
  useEffect(() => {
    if (inputValue.trim() === query.query.trim()) {
      return;
    }

    const timer = setTimeout(() => {
      const merged: CustomerQuery = { ...query, query: inputValue };
      const base = selectedId ? routes.customer(selectedId) : routes.customers;

      setLastWritten(inputValue.trim());
      navigate(`${base}${buildCustomerSearch(merged)}`, { replace: true });
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [inputValue, query, selectedId, navigate]);

  const customers = useCustomers(query);
  const isOffline = useOfflineBoundary(customers.error);
  const results = isOffline ? undefined : customers.data;

  // Sort does not change membership, so it is not part of this.
  const hasFilters =
    query.query.trim().length > 0 ||
    query.commercial !== "all" ||
    query.health !== "all";

  /**
   * Drop the selection only once a *settled, filtered* result set excludes it.
   *
   * The old version decided at navigation time against the previous result
   * set, so filtering a selected customer out left their detail on screen
   * beside a list that no longer contained them. Waiting for the new payload
   * also means a pending or failed query never clears a valid selection.
   *
   * `hasFilters` is the guard that keeps a dead link honest: with no filters
   * the list holds every account, so an absent id is an account that does not
   * exist, and the detail pane should say so rather than bounce to the list.
   *
   * `isFetching` is the other half, and it is not the same as `isPending`.
   * React Query serves the previous payload while a new one is in flight, so
   * on a filter change there is a window where `data` is the *old* result set.
   * Deciding in that window bounced customers who were still in the new list.
   */
  useEffect(() => {
    if (
      !selectedId ||
      !hasFilters ||
      !results ||
      customers.isPending ||
      customers.isFetching ||
      customers.isError
    ) {
      return;
    }

    const stillListed = results.customers.some(
      (item) => item.accountId === selectedId,
    );

    if (!stillListed) {
      navigate(`${routes.customers}${canonicalSearch}`, { replace: true });
    }
  }, [
    selectedId,
    hasFilters,
    results,
    customers.isPending,
    customers.isFetching,
    customers.isError,
    canonicalSearch,
    navigate,
  ]);

  function applyQuery(next: Partial<CustomerQuery>) {
    const merged: CustomerQuery = { ...query, ...next };
    const base = selectedId ? routes.customer(selectedId) : routes.customers;

    // Selection is kept here and re-checked against the new results by the
    // effect above, which is the only place that knows whether it survived.
    navigate(`${base}${buildCustomerSearch(merged)}`);
  }

  const listPane = (
    <CustomerList
      controls={
        <CustomerControls
          query={query}
          inputValue={inputValue}
          onInputChange={setInputValue}
          onQueryChange={applyQuery}
        />
      }
      customers={results?.customers ?? []}
      now={results?.asOf ?? ""}
      selectedId={selectedId}
      searchSuffix={canonicalSearch}
      isPending={customers.isPending && !isOffline}
      error={isOffline ? null : customers.error}
      onRetry={() => void customers.refetch()}
      retrying={customers.isFetching}
      hasFilters={hasFilters}
      onClearFilters={() => {
        setInputValue("");
        navigate(routes.customers);
      }}
    />
  );

  const headline = results ? customersHeadline(results.customers, hasFilters) : null;

  const pageHeadline = (
    <PageHeadline
      eyebrow="Customers"
      answer={
        headline?.answer ??
        (customers.isError && !isOffline ? "Customers could not be loaded." : "Loading customers.")
      }
      secondary={headline?.secondary ?? undefined}
    />
  );

  if (!isDesktop) {
    // On a phone the two routes are two screens. Detail owns its own shell so
    // it can carry a Back link.
    return selectedId ? (
      <CustomerDetail accountId={selectedId} />
    ) : (
      <AppShell>
        {pageHeadline}
        {listPane}
      </AppShell>
    );
  }

  // With nobody selected there is no second pane to reserve room for, and the
  // list is the whole point of the screen, so it takes the full width.
  if (!selectedId) {
    return (
      <AppShell>
        {pageHeadline}
        {listPane}
      </AppShell>
    );
  }

  return (
    <AppShell>
      {pageHeadline}
      <div className="grid grid-cols-[minmax(26rem,1.3fr)_minmax(0,1fr)] items-start gap-8">
        <div className="min-w-0">{listPane}</div>
        <div className="min-w-0 border-l border-hairline pl-8">
          <CustomerDetail accountId={selectedId} embedded />
        </div>
      </div>
    </AppShell>
  );
}

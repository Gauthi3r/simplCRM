/**
 * Customer list and detail queries.
 *
 * The list query key includes the whole `CustomerQuery`, so every filter and
 * sort combination is cached independently and switching back to one you have
 * already used is instant.
 */

import { useQuery } from "@tanstack/react-query";

import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import type { CustomerListView, CustomerQuery } from "@/lib/types";

export function useCustomers(query: CustomerQuery) {
  const client = usePortalClient();

  return useQuery<CustomerListView>({
    queryKey: portalKeys.customers(query),
    queryFn: () => client.listCustomers(query),
  });
}

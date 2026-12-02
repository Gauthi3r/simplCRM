/**
 * Customer detail query and its mutations.
 *
 * Each mutation invalidates the customer, the attention list and the customer
 * list rather than editing any component's state. A note cannot change the
 * attention list, but invalidating all three keeps every screen in step for
 * free and means no caller has to remember which mutation touches what.
 *
 * `useCompleteFollowUp` takes no account id at construction because Home
 * calls it once per card. Its `onSuccess` reads the id back from the
 * variables it was given, which is also the only place that knows which
 * customer to invalidate.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toast } from "@/components/base/toast/toast";
import { usePortalClient } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import type {
  AddFollowUpInput,
  CreateNoteInput,
  CustomerDetailView,
} from "@/lib/types";

export function useCustomer(accountId: string) {
  const client = usePortalClient();

  return useQuery<CustomerDetailView>({
    queryKey: portalKeys.customer(accountId),
    queryFn: () => client.getCustomer(accountId),
  });
}

function useInvalidateCustomer() {
  const queryClient = useQueryClient();

  return async (accountId: string) => {
    await queryClient.invalidateQueries({
      queryKey: portalKeys.customer(accountId),
    });
    await queryClient.invalidateQueries({ queryKey: portalKeys.today });
    await queryClient.invalidateQueries({ queryKey: portalKeys.customersRoot });
  };
}

function failureToast(title: string) {
  return (error: unknown) => {
    toast.error(title, {
      description: error instanceof Error ? error.message : undefined,
    });
  };
}

export function useCreateNote(accountId: string) {
  const client = usePortalClient();
  const invalidate = useInvalidateCustomer();

  return useMutation({
    mutationFn: (input: CreateNoteInput) => client.createNote(input),
    onSuccess: async () => {
      await invalidate(accountId);
      toast.success("Note added.");
    },
  });
}

export function useAddFollowUp(accountId: string) {
  const client = usePortalClient();
  const invalidate = useInvalidateCustomer();

  return useMutation({
    mutationFn: (input: AddFollowUpInput) => client.addFollowUp(input),
    onSuccess: async () => {
      await invalidate(accountId);
      toast.success("Follow-up added.");
    },
  });
}

export function useCompleteFollowUp() {
  const client = usePortalClient();
  const invalidate = useInvalidateCustomer();

  return useMutation({
    mutationFn: (input: { accountId: string; followUpId: string }) =>
      client.completeFollowUp(input.accountId, input.followUpId),
    onSuccess: async (_result, input) => {
      await invalidate(input.accountId);
      toast.success("Follow-up completed.");
    },
    onError: failureToast("That follow-up could not be completed."),
  });
}

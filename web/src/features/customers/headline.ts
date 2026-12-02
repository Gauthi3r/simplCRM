/**
 * The sentence the Customers screen opens with, built from the list
 * it is showing, so it can never disagree with the rows under it.
 *
 *   "128 customers."          "41 paying, 23 on trial."
 *   "3 customers match."      "1 paying, none on trial."     (filtered)
 *   "No customers yet."                                      (empty book)
 *   "No customers match."                                    (filtered to nothing)
 *
 * "Paying" is the `paying` state only. An account in its grace period has a
 * failed payment, so counting it as paying would be the flattering number.
 * Pure, so the zero and one cases are tested without rendering a page.
 */

import { countPhrase } from "@/components/page";
import type { CustomerListItem } from "@/lib/types";

export type CustomersHeadline = { answer: string; secondary: string | null };

export function customersHeadline(
  customers: readonly Pick<CustomerListItem, "commercialState">[],
  filtered: boolean,
): CustomersHeadline {
  const total = customers.length;

  if (total === 0) {
    return {
      answer: filtered ? "No customers match." : "No customers yet.",
      secondary: null,
    };
  }

  const answer = filtered
    ? `${countPhrase(total, "customer matches", "customers match")}.`
    : `${countPhrase(total, "customer", "customers")}.`;

  const paying = customers.filter((c) => c.commercialState === "paying").length;
  const trial = customers.filter((c) => c.commercialState === "trial").length;

  const secondary =
    paying === 0 && trial === 0
      ? "None paying or on trial."
      : `${paying === 0 ? "None" : paying} paying, ${trial === 0 ? "none" : trial} on trial.`;

  return { answer, secondary };
}

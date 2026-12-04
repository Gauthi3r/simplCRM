/**
 * The browser tab's title for the screen on show.
 *
 * Every screen names itself, so a tab, a bookmark and a screen reader's
 * page announcement say where the operator is. `null` keeps the product name
 * alone, for a screen whose subject has not loaded yet. `enabled: false` leaves
 * the title to a screen nested inside, such as a customer's detail beside the
 * list.
 */

import { useEffect } from "react";

export const PRODUCT_NAME = "SimplCRM";

export function pageTitle(title: string | null): string {
  return title ? `${title} · ${PRODUCT_NAME}` : PRODUCT_NAME;
}

export function usePageTitle(title: string | null, enabled = true): void {
  useEffect(() => {
    if (enabled) document.title = pageTitle(title);
  }, [title, enabled]);
}

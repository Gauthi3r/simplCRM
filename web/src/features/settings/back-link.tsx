/**
 * "Back" for the two screens the avatar menu opens (Settings, Connected
 * agents): it returns to the page the menu was opened from.
 *
 * The browser already knows that page, so Back is `history.back()`. It falls
 * back to Home when there is nothing in this tab to go back to: a link opened
 * in a fresh tab, or the consent screen an agent's sign-in sent the operator
 * to from another site. The Navigation API answers that exactly where the
 * browser has it (same-origin entries only); elsewhere the history length is
 * the best available answer.
 *
 * It is a real link to Home, so a middle click or a long press still does
 * something sensible.
 */

import { RiArrowLeftLine } from "@remixicon/react";
import type { MouseEvent } from "react";
import { useLocation } from "wouter";

import { LinkButton } from "@/components/base/buttons/link-button";
import { routes } from "@/lib/routes";

type NavigationLike = { canGoBack?: boolean };

/** Whether this tab holds an earlier page of the portal to go back to. */
export function canGoBackInApp(win: Window = window): boolean {
  const navigation = (win as Window & { navigation?: NavigationLike }).navigation;
  if (navigation && typeof navigation.canGoBack === "boolean") {
    return navigation.canGoBack;
  }
  return win.history.length > 1;
}

export function BackLink() {
  const [, navigate] = useLocation();

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    // Leave modified clicks to the browser: they open Home in a new tab.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    if (canGoBackInApp()) {
      window.history.back();
    } else {
      navigate(routes.home);
    }
  }

  return (
    <LinkButton
      href={routes.home}
      onClick={onClick}
      variant="secondary"
      leadingIcon={RiArrowLeftLine}
      className="-ml-1 min-h-11 self-start px-1"
    >
      Back
    </LinkButton>
  );
}

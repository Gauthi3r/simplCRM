/**
 * The signed-in application frame.
 *
 * - **A top row** on desktop: the wordmark at the left edge of the content
 *   width and the avatar at the right, with the floating nav pill fixed at
 *   the top centre between them. The row scrolls away; the pill does not.
 *   On a phone the row shows only where a screen asks for it
 *   (`brandOnPhone`, Home), because the avatar belongs top right of Home
 *   on a phone and every other phone screen opens on its sentence.
 * - **The floating nav** (`shell/floating-nav.tsx`), bottom centre on a
 *   phone. A screen can hide it on phones with `hideNavOnPhone`.
 * - **One content width**: 1120px with 16px gutters on a phone and 24px
 *   above (`PageContainer`). Every screen shares it.
 *
 * `title` renders a plain title row (an `<h1>` and an optional back link).
 * Most screens omit it and open with a `PageHeadline` sentence instead
 * (`components/page/`), which is their `<h1>`.
 *
 * `useIsDesktop` stays because the customers screen uses 900px to decide
 * whether it has room for a detail pane beside the list.
 */

import { RiArrowLeftLine } from "@remixicon/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";

import { PageContainer } from "@/components/page/page-container";
import { AvatarMenu } from "@/components/shell/avatar-menu";
import { Wordmark } from "@/components/shell/wordmark";
import { FloatingNav } from "@/components/shell/floating-nav";
import { useFixtureToolbar } from "@/lib/portal-client";
import { cx } from "@/utils/cx";

export const DESKTOP_QUERY = "(min-width: 900px)";

export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window === "undefined"
      ? false
      : window.matchMedia(DESKTOP_QUERY).matches,
  );

  useEffect(() => {
    const query = window.matchMedia(DESKTOP_QUERY);
    const update = () => setIsDesktop(query.matches);

    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return isDesktop;
}

const MAIN_ID = "portal-main";

export function AppShell({
  children,
  title,
  backHref,
  contentClassName,
  brandOnPhone = false,
  hideNavOnPhone = false,
  fillHeight = false,
}: {
  children: ReactNode;
  /** A plain title row. Omit it on a screen that opens with a PageHeadline. */
  title?: string;
  backHref?: string;
  /** Layout for the content under the title. The width is not negotiable. */
  contentClassName?: string;
  /** Show the wordmark and avatar row on a phone too (Home). */
  brandOnPhone?: boolean;
  /** Hide the floating nav below 768px. */
  hideNavOnPhone?: boolean;
  /**
   * From 768px, fill the window under the nav instead of growing with the
   * content, with 24px above and below, for a screen whose panes scroll inside.
   */
  fillHeight?: boolean;
}) {
  const toolbar = useFixtureToolbar();
  const mainRef = useRef<HTMLElement>(null);
  const [skipVisible, setSkipVisible] = useState(false);
  const [path] = useLocation();

  /**
   * A new screen starts at its top.
   *
   * Keyed on the path alone, never the query string: search and filters write
   * to the query on every keystroke, and scrolling the list away under the
   * person typing into it is the bug this would otherwise introduce. Only on
   * an actual change, so a browser restoring a position on reload is left
   * alone.
   */
  const previousPath = useRef(path);
  useEffect(() => {
    if (previousPath.current !== path) {
      previousPath.current = path;
      window.scrollTo(0, 0);
    }
  }, [path]);

  return (
    <div className={cx("flex min-h-dvh flex-col bg-background-full", fillHeight && "md:h-dvh")}>
      {/*
        Focus is moved in the handler rather than left to the fragment,
        because browsers disagree about whether a hash target takes focus.
        Visibility is React state rather than `focus:not-sr-only`, whose
        `position` would race `fixed` on emit order.
      */}
      <a
        href={`#${MAIN_ID}`}
        onFocus={() => setSkipVisible(true)}
        onBlur={() => setSkipVisible(false)}
        className={
          skipVisible
            ? "fixed top-3 left-3 z-50 rounded-full border border-hairline bg-background-primary-default px-4 py-3 text-body-medium ring-2 ring-border-focus-ring"
            : "sr-only"
        }
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>

      <PageContainer
        as="header"
        data-brand-on-phone={brandOnPhone ? "true" : undefined}
        className={cx(
          // Never shrinks: with `fillHeight` the shell is exactly the window's
          // height, and a flex child may otherwise give up height there and
          // move the wordmark row.
          "flex shrink-0 items-center gap-3",
          "pt-[calc(env(safe-area-inset-top)+0.75rem)] md:pt-[calc(env(safe-area-inset-top)+1.5rem)]",
          // The row is as tall as the nav pill (46px) so the wordmark, the
          // pill and the avatar share one centre line.
          "md:h-[calc(env(safe-area-inset-top)+1.5rem+2.875rem)]",
          // On a phone the row is Home's only, except that the demo build
          // keeps it for the Demo button, which has nowhere else to live.
          !brandOnPhone && !toolbar && "max-md:hidden",
        )}
      >
        <Wordmark
          className={cx("-ml-1 px-1", !brandOnPhone && "max-md:hidden")}
        />
        <div className="flex-1" />
        {toolbar}
        <AvatarMenu className={brandOnPhone ? undefined : "max-md:hidden"} />
      </PageContainer>

      <FloatingNav hiddenOnPhone={hideNavOnPhone} />

      <PageContainer
        as="main"
        id={MAIN_ID}
        ref={mainRef}
        tabIndex={-1}
        className={cx(
          "flex flex-1 flex-col gap-6 outline-none",
          brandOnPhone || toolbar
            ? "pt-4"
            : "pt-[calc(env(safe-area-inset-top)+1.5rem)]",
          fillHeight ? "md:min-h-0 md:pt-6" : "md:pt-16",
          hideNavOnPhone ? "pb-6" : "pb-safe-nav",
          fillHeight ? "md:pb-6" : "md:pb-16",
        )}
      >
        {title || backHref ? (
          <div className="flex items-center gap-2">
            {backHref ? (
              <Link
                href={backHref}
                aria-label="Back"
                className={cx(
                  "-ml-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none",
                  "text-foreground-icon-primary hover:bg-background-primary-hover",
                  "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                )}
              >
                <RiArrowLeftLine aria-hidden className="size-5" />
              </Link>
            ) : null}

            {title ? (
              <h1 className="min-w-0 flex-1 truncate text-crm-section text-text-primary">
                {title}
              </h1>
            ) : null}
          </div>
        ) : null}

        <div className={cx("flex-1", fillHeight && "md:min-h-0", contentClassName ?? "flex flex-col gap-6")}>
          {children}
        </div>
      </PageContainer>
    </div>
  );
}

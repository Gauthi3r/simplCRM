/**
 * The app's one navigation: a floating pill at every width.
 *
 * - **Desktop (>= 768px):** fixed at the top centre, icon and label on all
 *   three items. The wordmark and avatar sit at either end of the same row,
 *   rendered by the shell, not here.
 * - **Phone:** fixed at the bottom centre above the safe area. Icons only,
 *   except the active item, which carries its label. Tablets (768 to
 *   1024px) keep the top position but use the phone's icons-only items.
 *   Every target is at least 44px tall (`min-h-11`); a test asserts it, because a later styling pass is
 *   exactly the thing that shaves it off without noticing.
 *
 * The active item is ink with white text. Its fill is one shared `layoutId`
 * element that travels between items on the LAYOUT spring, never a
 * per-item background flip; reduced motion makes the move instant.
 *
 * `hiddenOnPhone` removes the bar below 768px. Routes ask for it through
 * `AppShell`'s `hideNavOnPhone`, not by rendering their own shell.
 */

import {
  RiGroupLine,
  RiHome5Line,
  RiLineChartLine,
  type RemixiconComponentType,
} from "@remixicon/react";
import { motion, useReducedMotion } from "motion/react";
import { Link, useLocation } from "wouter";

import { routes } from "@/lib/routes";
import { cx } from "@/utils/cx";

export const NAV_ITEMS: ReadonlyArray<{
  href: string;
  label: string;
  icon: RemixiconComponentType;
}> = [
  { href: routes.home, label: "Home", icon: RiHome5Line },
  { href: routes.growth, label: "Growth", icon: RiLineChartLine },
  { href: routes.customers, label: "Customers", icon: RiGroupLine },
];

const HIGHLIGHT_ID = "portal-nav-active";

/** The spring the active fill travels on between items. */
const LAYOUT = { type: "spring", stiffness: 550, damping: 40 } as const;

/**
 * A destination owns its own path and everything under it, which is what
 * puts `/customers/nadia-haddad` on Customers.
 */
export function activeNavHref(path: string): string | null {
  return (
    NAV_ITEMS.find(
      (item) => path === item.href || path.startsWith(`${item.href}/`),
    )?.href ?? null
  );
}

export function FloatingNav({
  hiddenOnPhone = false,
}: {
  hiddenOnPhone?: boolean;
}) {
  const [path] = useLocation();
  const activeHref = activeNavHref(path);
  const reduceMotion = useReducedMotion();

  return (
    <div
      data-nav-hidden-on-phone={hiddenOnPhone ? "true" : undefined}
      className={cx(
        "pointer-events-none fixed inset-x-0 z-30 flex justify-center",
        "bottom-0 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]",
        "md:top-6 md:bottom-auto md:pb-0",
        hiddenOnPhone && "max-md:hidden",
      )}
    >
      <nav
        aria-label="Sections"
        className={cx(
          "pointer-events-auto inline-flex items-center gap-0.5 rounded-full p-1",
          "border border-hairline bg-background-primary-default/95 shadow-lg backdrop-blur",
        )}
      >
        {NAV_ITEMS.map((item) => {
          const isActive = item.href === activeHref;
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={isActive ? "page" : undefined}
              data-active={isActive ? "true" : undefined}
              className={cx(
                "relative flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3.5",
                "md:min-h-9 md:px-4",
                "text-body-medium outline-none transition-colors duration-150",
                "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                isActive
                  ? "text-on-ink"
                  : "text-text-secondary hover:text-text-primary",
              )}
            >
              {isActive ? (
                <motion.span
                  aria-hidden
                  layoutId={HIGHLIGHT_ID}
                  transition={reduceMotion ? { duration: 0 } : LAYOUT}
                  className="absolute inset-0 rounded-full bg-ink"
                />
              ) : null}

              <Icon aria-hidden className="relative size-5 shrink-0 md:size-[18px]" />

              <span
                aria-hidden
                className={cx(
                  "relative whitespace-nowrap",
                  // Phones and tablets show only the active label, so the
                  // pill stays clear of the wordmark and the avatar.
                  !isActive && "max-lg:hidden",
                )}
              >
                {item.label}
              </span>

            </Link>
          );
        })}
      </nav>
    </div>
  );
}

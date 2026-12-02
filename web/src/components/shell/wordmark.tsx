/**
 * The SimplCRM wordmark: the mark (one customer record, a card with its name
 * line and the dot of "this one needs you"), then "simpl" in ink semibold and
 * "crm" in tertiary grey, as on the marketing site.
 *
 * Rendered as inline SVG and text, not an image, so it inherits Inter and
 * needs no request. It is a link home: the conventional place to click to get
 * back to the start.
 */

import { Link } from "wouter";

import { routes } from "@/lib/routes";
import { cx } from "@/utils/cx";

/** The mark alone. Ink card, white lines, the green dot. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" aria-hidden className={cx("size-[22px] shrink-0", className)}>
      <rect x="2.5" y="5" width="23" height="18" rx="5" className="fill-ink" />
      <rect x="7" y="10.5" width="9" height="2.4" rx="1.2" fill="#fff" />
      <rect x="7" y="15.3" width="6" height="2.4" rx="1.2" fill="#fff" opacity=".55" />
      <circle cx="20" cy="11.7" r="2.6" className="fill-accent-600" />
    </svg>
  );
}

function Letters() {
  return (
    <span aria-hidden className="text-headline-regular tracking-[-0.02em] text-text-tertiary">
      <span className="font-semibold text-text-primary">simpl</span>crm
    </span>
  );
}

export function Wordmark({
  className,
  asLink = true,
}: {
  className?: string;
  /** False renders the mark alone, for the signed-out sign-in screen. */
  asLink?: boolean;
}) {
  if (!asLink) {
    return (
      <span aria-hidden className={cx("inline-flex items-center gap-2 select-none", className)}>
        <Mark />
        <Letters />
      </span>
    );
  }

  return (
    <Link
      href={routes.home}
      aria-label="SimplCRM, home"
      className={cx(
        "inline-flex min-h-11 items-center gap-2 rounded-lg outline-none select-none",
        "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        className,
      )}
    >
      <Mark />
      <Letters />
    </Link>
  );
}

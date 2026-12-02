/**
 * The two card surfaces. Lists live on the page with hairline
 * dividers; reach for a card only to group, and never put a card inside a
 * card. There are no full-black cards: black is for chart marks and buttons.
 *
 * - `SurfaceCard`: white, 24px radius, 1px hairline. Stat cards, charts,
 *   "Running by Itself".
 * - `TrayCard`: tray grey (#F7F7F7), 24px radius, no border. For "Needs
 *   You": the things to act on. Its rows are white
 *   `TrayItem`s, 16px radius.
 *
 *   <TrayCard title="Needs You" aside="4">
 *     <TrayItem href="/customers/nadia-haddad">…</TrayItem>
 *   </TrayCard>
 *
 * Both are `<section>`s labelled by their title when they have one.
 */

import { useId, type ReactNode } from "react";
import { Link } from "wouter";

import { SectionHeader } from "@/components/page/section-header";
import { cx } from "@/utils/cx";

type CardProps = {
  /** Title Case: "Needs You", "Running by Itself". */
  title?: ReactNode;
  /** A caveat behind an info icon beside the title. */
  info?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Inner padding. Defaults to 20px on a phone, 24px above. */
  padded?: boolean;
};

function CardShell({
  title,
  info,
  aside,
  children,
  className,
  padded = true,
  surface,
}: CardProps & { surface: string }) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className={cx(
        "flex min-w-0 flex-col gap-4 rounded-3xl",
        padded && "p-5 md:p-6",
        surface,
        className,
      )}
    >
      {title ? (
        <SectionHeader id={titleId} title={title} info={info} aside={aside} size="sm" />
      ) : null}
      {children}
    </section>
  );
}

export function SurfaceCard(props: CardProps) {
  return (
    <CardShell
      {...props}
      surface="border border-hairline bg-background-primary-default"
    />
  );
}

export function TrayCard(props: CardProps) {
  return <CardShell {...props} surface="bg-tray" />;
}

/**
 * A white row inside a TrayCard. With `href` the whole row is one link
 * (wouter), at least 44px tall, so a row's "View" or "Open" is a thumb-sized
 * target rather than a word at the far edge.
 */
export function TrayItem({
  children,
  className,
  href,
}: {
  children: ReactNode;
  className?: string;
  href?: string;
}) {
  const rowClass = cx(
    "flex min-w-0 items-center gap-3 rounded-2xl bg-background-primary-default px-4 py-3",
    className,
  );

  if (href) {
    return (
      <Link
        href={href}
        className={cx(
          rowClass,
          "min-h-11 outline-none transition-colors",
          "hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        )}
      >
        {children}
      </Link>
    );
  }

  return <div className={rowClass}>{children}</div>;
}

/**
 * The small rounded label on rows and cards: an event ("Signed up",
 * "Subscribed · £19"), a state ("Draft ready", "Needs you") or a fact
 * ("iPhone"). Full pill, 12/16 medium, one line.
 *
 * Tones, from the designs:
 * - `paying`   solid green, white text: a subscription or payment event.
 * - `positive` green tint: healthy or good news ("Draft ready").
 * - `warning`  amber tint: needs a look ("Needs you").
 * - `danger`   red tint: money at risk or a failure.
 * - `ink`      solid ink, white text: a stage that must stand out
 *              ("Trial · day 6 of 14").
 * - `neutral`  tray grey: a plain fact ("First check recorded").
 * - `outline`  hairline border on white: the quietest ("Signed up", "Web").
 *
 * Green means growth, paying or healthy and nothing else; amber and red
 * are warnings and failures only.
 *
 * BoardUI's Chip is the registry's nearest piece, but it is a 6px-radius tag
 * on its own status palette; the CRM designs use full pills on the brand
 * tones, so this composes the same recipe on our tokens rather than recolouring
 * Chip for every call.
 */

import type { ReactNode } from "react";

import { cx } from "@/utils/cx";

export type PillTone =
  | "paying"
  | "positive"
  | "warning"
  | "danger"
  | "ink"
  | "neutral"
  | "outline";

const TONES: Record<PillTone, string> = {
  paying: "bg-accent-600 text-on-ink",
  positive: "bg-accent-50 text-accent-700",
  warning: "bg-warning-tint text-warning-text",
  danger: "bg-danger-tint text-danger-text",
  ink: "bg-ink text-on-ink",
  neutral: "bg-tray text-text-primary",
  outline: "border border-hairline bg-background-primary-default text-text-primary",
};

export function EventPill({
  tone = "outline",
  children,
  className,
}: {
  tone?: PillTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      data-pill
      data-tone={tone}
      className={cx(
        "inline-flex h-6 max-w-full items-center rounded-full px-2.5 whitespace-nowrap",
        "text-caption-1-medium",
        TONES[tone],
        className,
      )}
    >
      <span className="truncate">{children}</span>
    </span>
  );
}

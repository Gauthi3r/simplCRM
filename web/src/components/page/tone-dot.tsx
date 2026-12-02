/**
 * A status dot with a meaning, not a colour: `healthy` is the
 * green accent, `warning` amber, `danger` red, `neutral` grey. Wraps
 * BoardUI's StatusDot (12px, a 6px dot on a tinted halo).
 *
 * Colour alone never carries the state: put the reason in words beside it
 * ("Sender paused", "Not set up"). The dot is aria-hidden; pass `label` when
 * nothing nearby says it.
 *
 *   <ToneDot tone="warning" /> Paused: the mode changed
 */

import { StatusDot } from "@/components/base/badges/status-dot";

export type Tone = "healthy" | "warning" | "danger" | "neutral";

const COLOR = {
  healthy: "green",
  warning: "amber",
  danger: "red",
  neutral: "neutral",
} as const;

export function ToneDot({
  tone,
  label,
  className,
}: {
  tone: Tone;
  /** Screen-reader text, only when no visible text states the tone. */
  label?: string;
  className?: string;
}) {
  return (
    <>
      <StatusDot color={COLOR[tone]} data-tone={tone} className={className} />
      {label ? <span className="sr-only">{label}</span> : null}
    </>
  );
}

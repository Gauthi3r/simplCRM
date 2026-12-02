/**
 * The sentence a page opens with, instead of a title.
 *
 * The answer in ink, the secondary fact in tertiary grey, both inside one
 * `<h1>` so a screen reader hears one sentence. 36/44 on desktop, 26/32 on a
 * phone. Build both halves from real data, and make them true at zero: "No new
 * sign-ups since yesterday." is a sentence, "0 new sign-ups" is a readout.
 * `countPhrase` below is the helper for that.
 *
 *   <PageHeadline
 *     eyebrow="Tuesday 10 November"
 *     answer="3 new sign-ups and 1 new subscription since yesterday."
 *     secondary="2 customers are waiting for a reply."
 *     aside={<RangeControl … />}
 *   />
 *
 * `eyebrow` is the small line above (a date, the page name, the sender's
 * status line); pass a node to colour it, e.g. a ToneDot plus text. `aside`
 * is the one control a page may put beside its sentence (Pause sending, the
 * Growth range); it sits bottom-right on desktop and under the sentence on a
 * phone.
 */

import type { ReactNode } from "react";

import { cx } from "@/utils/cx";

export function PageHeadline({
  eyebrow,
  answer,
  secondary,
  aside,
  className,
}: {
  eyebrow?: ReactNode;
  answer: ReactNode;
  secondary?: ReactNode;
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-8",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-2 md:gap-3">
        {eyebrow ? (
          <div className="text-body-regular text-text-secondary">{eyebrow}</div>
        ) : null}
        {/* 820px, the measure the designs give the sentence (two lines on Home at 1440). */}
        <h1 className="max-w-[51.25rem] text-crm-headline-responsive text-pretty text-text-primary">
          {answer}
          {secondary ? (
            <>
              {" "}
              <span className="text-text-tertiary">{secondary}</span>
            </>
          ) : null}
        </h1>
      </div>
      {aside ? <div className="shrink-0">{aside}</div> : null}
    </div>
  );
}

/**
 * "No new sign-ups", "1 new sign-up", "3 new sign-ups".
 *
 * `zero` replaces the whole phrase at 0, because the zero case is where a
 * template sentence usually stops being English.
 */
export function countPhrase(
  count: number,
  one: string,
  many: string,
  zero?: string,
): string {
  if (count === 0 && zero !== undefined) return zero;
  return `${count} ${count === 1 ? one : many}`;
}

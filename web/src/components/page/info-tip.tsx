/**
 * A small info icon whose tooltip carries a caveat a number would be
 * misleading without: "Recorded daily since 11 Nov", "Emailed instead on
 * iPhone". One or two short sentences, never a paragraph.
 *
 *   <SectionHeader title="Paying Customers" info="For accounts still on the books." />
 *   <InfoTip label="About iPhone replies">A reply that mentions prices…</InfoTip>
 *
 * BoardUI's `Tooltip` opens on hover and on keyboard focus. A phone has
 * neither, so a tap opens it too (the tooltip is controlled, and a press
 * opens it); tapping anywhere else blurs the button and closes it, and Escape
 * closes it on a keyboard. The tooltip text is also the button's
 * description, so a screen reader hears it on focus.
 *
 * The target is 44px on a phone and 32px from 768px, drawn around a 16px
 * icon with negative margins so the icon sits in a line of text without
 * making the line taller.
 */

import { RiInformationLine } from "@remixicon/react";
import { useState, type ReactNode } from "react";
import { Button as AriaButton } from "react-aria-components";

import { Tooltip, TooltipTrigger } from "@/components/base/tooltip/tooltip";
import { cx } from "@/utils/cx";

export function InfoTip({
  label,
  children,
  className,
}: {
  /** The button's name: "About this figure". */
  label: string;
  /** The tooltip: one or two short sentences. */
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <TooltipTrigger isOpen={open} onOpenChange={setOpen}>
      <AriaButton
        aria-label={label}
        onPress={() => setOpen(true)}
        className={cx(
          "-m-3.5 inline-flex size-11 shrink-0 cursor-help items-center justify-center rounded-full align-middle outline-none md:-m-2 md:size-8",
          "text-text-tertiary hover:text-text-secondary",
          "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
          className,
        )}
      >
        <RiInformationLine aria-hidden className="size-4" />
      </AriaButton>
      <Tooltip size="md" placement="top" className="max-w-[min(280px,calc(100vw-2rem))]">
        {children}
      </Tooltip>
    </TooltipTrigger>
  );
}

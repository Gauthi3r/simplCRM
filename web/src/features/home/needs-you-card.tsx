/**
 * "Needs you": the grey tray of things to act on (`needs-you.ts`). Each row
 * is one link, to the customer.
 *
 * While the attention list loads the card says so; a failed read is a row of
 * its own with Retry, so it never reads as "nothing needs you".
 */

import { RiRefreshLine } from "@remixicon/react";

import { Button } from "@/components/base/buttons/button";
import { ToneDot, TrayCard, TrayItem } from "@/components/page";
import { errorMessage } from "@/lib/errors";

import type { NeedsYouItem } from "./needs-you";

export function NeedsYouCard({
  items,
  todayState,
  todayError,
  onRetry,
  retrying,
}: {
  items: readonly NeedsYouItem[];
  todayState: "ready" | "loading" | "error";
  todayError?: unknown;
  onRetry: () => void;
  retrying: boolean;
}) {
  const settled = todayState === "ready";

  return (
    <TrayCard title="Needs You" aside={settled ? String(items.length) : undefined}>
      {items.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <TrayItem href={item.href}>
                <ToneDot tone={item.tone} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body-medium text-text-primary">{item.title}</span>
                  <span className="text-pretty text-caption-1-regular text-text-secondary">
                    {item.detail}
                  </span>
                </span>
                <span className="shrink-0 text-body-medium text-text-primary">{item.action}</span>
              </TrayItem>
            </li>
          ))}
        </ul>
      ) : null}

      {todayState === "loading" ? (
        <p className="text-body-regular text-text-secondary" aria-live="polite">
          Checking what needs you
        </p>
      ) : null}

      {todayState === "error" ? (
        <TrayItem className="flex-wrap">
          <p role="alert" className="min-w-0 flex-1 text-body-regular text-text-secondary">
            {errorMessage(todayError, "Follow-ups, payments and trials could not be loaded.")}
          </p>
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiRefreshLine}
            onClick={onRetry}
            disabled={retrying}
            className="min-h-11 md:min-h-8"
          >
            {retrying ? "Retrying" : "Retry"}
          </Button>
        </TrayItem>
      ) : null}

      {settled && items.length === 0 ? (
        <p className="text-body-regular text-text-secondary">Nothing needs you right now.</p>
      ) : null}
    </TrayCard>
  );
}

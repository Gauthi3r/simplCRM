/**
 * Empty, loading and error states. Every screen uses these.
 *
 *   <LoadingState label="Loading Home" />                 skeleton rows, aria-busy
 *   <EmptyState title="No sign-ups yet" description="…" /> quiet, in place
 *   <ErrorState title="Could not load Home" description={errorMessage(e, "…")}
 *     onRetry={() => void query.refetch()} retrying={query.isFetching} />
 *
 * An empty state says what is true and, when there is one, the next step; it
 * never pretends to be an error. An error state is `role="alert"`, names what
 * failed in plain words and offers Retry.
 */

import { RiErrorWarningLine, RiRefreshLine } from "@remixicon/react";
import type { ReactNode } from "react";

import { Button } from "@/components/base/buttons/button";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { cx } from "@/utils/cx";

export function LoadingState({
  label = "Loading",
  rows = 4,
  className,
}: {
  label?: string;
  rows?: number;
  className?: string;
}) {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className={cx("flex flex-col gap-6", className)}
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden className="flex flex-col gap-3">
        <Skeleton shape="text" className="h-4 w-40" />
        <Skeleton shape="text" className="h-8 w-full max-w-xl" />
      </div>
      <div aria-hidden className="flex flex-col">
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            className="flex min-h-16 items-center gap-3 border-b border-hairline py-3"
          >
            <Skeleton shape="circle" className="size-10" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton shape="text" className="h-3.5 w-1/3" />
              <Skeleton shape="text" className="h-3 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex flex-col items-start gap-2 rounded-3xl bg-tray px-5 py-6 md:px-6",
        className,
      )}
    >
      <p className="text-crm-section-sm text-text-primary">{title}</p>
      {description ? (
        <p className="max-w-prose text-body-regular text-text-secondary">{description}</p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  description,
  onRetry,
  retrying = false,
  className,
}: {
  title?: string;
  description: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cx(
        "flex flex-col gap-3 rounded-3xl border border-hairline bg-background-primary-default p-5 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <p className="flex min-w-0 items-start gap-2 text-body-regular text-text-secondary">
        <RiErrorWarningLine aria-hidden className="mt-0.5 size-4 shrink-0 text-danger-text" />
        <span>
          <span className="text-body-medium text-text-primary">{title}.</span>{" "}
          {description}
        </span>
      </p>
      {onRetry ? (
        <Button
          variant="secondary"
          onClick={onRetry}
          disabled={retrying}
          leadingIcon={RiRefreshLine}
          className="shrink-0 self-start sm:self-auto"
        >
          {retrying ? "Retrying…" : "Retry"}
        </Button>
      ) : null}
    </div>
  );
}

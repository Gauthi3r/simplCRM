/**
 * Identity, standing, the dated facts, and the things the operator can do
 * from here: write an email, add a note.
 *
 * "Email" is a plain `mailto:` link, so it opens whatever mail app the
 * operator uses. It renders only when the account has an address.
 */

import { RiMailLine, RiStickyNoteAddLine } from "@remixicon/react";

import { Avatar } from "@/components/base/avatar/avatar";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { FactList } from "@/features/customer/parts";
import { CommercialPill, HealthPill } from "@/features/customer/state-pills";
import {
  displayNameFor,
  EM_DASH,
  formatAbsolute,
  formatRelative,
  initialsFor,
} from "@/lib/format";
import { formatPlan } from "@/lib/money";
import { useTimeZone } from "@/lib/use-session";
import type { CustomerDetailView } from "@/lib/types";

/**
 * A `mailto:` link for a plain address, or null. The address is projected from
 * a user-supplied field, so anything that is not a bare address gets no link
 * rather than a link that could carry extra headers.
 */
export function mailtoHref(email: string | null): string | null {
  const value = email?.trim() ?? "";
  if (!/^[^\s@?&#<>"]+@[^\s@?&#<>"]+\.[^\s@?&#<>"]+$/.test(value)) {
    return null;
  }
  return `mailto:${value}`;
}

/** "12 (3 in the last 30 days)", or the dash when nothing was counted. */
function formatActivity(total: number | null, recent: number | null): string {
  if (total === null) {
    return EM_DASH;
  }
  return recent === null ? String(total) : `${total} (${recent} in the last 30 days)`;
}

export function CustomerHeader({
  account,
  now,
  onAddNote,
  headingLevel = 2,
}: {
  account: CustomerDetailView["account"];
  now: string;
  onAddNote: () => void;
  /** 1 when the customer screen stands alone (a phone), 2 beside the list. */
  headingLevel?: 1 | 2;
}) {
  const label = displayNameFor(account.displayName, account.currentEmail);
  const emailHref = mailtoHref(account.currentEmail);
  const timeZone = useTimeZone();
  const Heading = headingLevel === 1 ? "h1" : "h2";

  return (
    <section aria-label="Customer identity" className="flex flex-col gap-5">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar
          size="xl"
          color={account.commercialState === "paying" ? "paying" : "tray"}
          initials={initialsFor(label)}
        />
        <div className="flex min-w-0 flex-col">
          <Heading className="truncate text-crm-section text-text-primary">{label}</Heading>
          <p className="truncate text-body-regular text-text-secondary">
            {account.currentEmail ?? "No email on the account"}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <CommercialPill state={account.commercialState} />
        <HealthPill health={account.productHealth} />
      </div>

      <div className="flex flex-wrap gap-2">
        {emailHref ? (
          <ButtonLink href={emailHref} leadingIcon={RiMailLine} className="max-md:h-11">
            Email
          </ButtonLink>
        ) : null}
        <Button
          variant="secondary"
          leadingIcon={RiStickyNoteAddLine}
          onClick={onAddNote}
          className="max-md:h-11"
        >
          Add Note
        </Button>
      </div>

      {/*
        Label left, value right, one fact per row. This used to be a two-column
        grid behind a container query so it would not squeeze two columns into
        the ~400px detail pane; one column at every width answers that for good,
        because a row never competes with a neighbour for space.
      */}
      <FactList
        facts={[
          { term: "Signed up", value: formatAbsolute(account.signedUpAt, timeZone) },
          { term: "Source", value: account.source ?? EM_DASH },
          { term: "Plan", value: account.plan ? formatPlan(account.plan) : EM_DASH },
          {
            term: account.commercialState === "trial" ? "Trial ends" : "Plan runs to",
            value: formatAbsolute(account.commercialEndsAt, timeZone),
          },
          { term: "First activity", value: formatAbsolute(account.firstActivityAt, timeZone) },
          {
            term: "Activity",
            value: formatActivity(account.activityCount, account.recentActivityCount),
          },
          { term: "Last activity", value: formatRelative(account.lastActivityAt, now) },
          { term: "Last signed in", value: formatRelative(account.lastOpenedAt, now) },
        ]}
      />
    </section>
  );
}

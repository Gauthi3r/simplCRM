/**
 * Add a follow-up.
 *
 * The sheet component stays mounted and is driven by `open`; the fields reset
 * on the transition into open rather than by remounting it under a `key`.
 * Remounting after a save would destroy this component's mutation observer,
 * so React Query would drop the `mutate` callback that closes the sheet and it
 * would sit open over a save that actually succeeded. State is adjusted during
 * render, as the customer list does with its search box, so a reopen shows
 * blank fields in one pass.
 *
 * The limits below are the server's, to the character. A sheet that accepts
 * more than the callable does turns a typed paragraph into a rejection after
 * the round trip, which is the one failure this screen can avoid entirely. The
 * server is still the authority: its rejection is caught and shown here rather
 * than assumed impossible.
 */

import { useRef, useState } from "react";

import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Textarea } from "@/components/base/textarea/textarea";
import { FormSheet } from "@/components/kit/form-sheet";
import { DateField } from "@/features/customer/date-field";
import { FormError } from "@/features/customer/parts";
import { useAddFollowUp } from "@/features/customer/use-customer";
import { codePointLength, dueDateToIso } from "@/lib/format";
import { useTimeZone } from "@/lib/use-session";
import { dateAfterDaysIn } from "@/lib/zoned-time";

const TITLE_MAX = 160;
const REASON_MAX = 1000;
// Ending the 365th calendar date can exceed the callable's 365-day instant
// limit. One fewer calendar date remains valid even across a DST change.
const FOLLOW_UP_MAX_DAYS = 364;

export function FollowUpSheet({
  accountId,
  now,
  open,
  onOpenChange,
}: {
  accountId: string;
  now: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const timeZone = useTimeZone();
  const [dueAt, setDueAt] = useState(() => dateAfterDaysIn(now, 1, timeZone));
  const maxDueAt = dateAfterDaysIn(now, FOLLOW_UP_MAX_DAYS, timeZone);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const addFollowUp = useAddFollowUp(accountId);

  // Reset on the closed-to-open transition, so opening the sheet a second time
  // starts blank rather than with what was typed the first time.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);

    if (open) {
      setTitle("");
      setReason("");
      setDueAt(dateAfterDaysIn(now, 1, timeZone));
      setError(null);
    }
  }

  function fail(message: string) {
    setError(message);
    requestAnimationFrame(() => errorRef.current?.focus());
  }

  function submit() {
    const trimmedTitle = title.trim();
    const trimmedReason = reason.trim();

    if (trimmedTitle.length === 0) {
      fail("The title cannot be empty.");
      return;
    }
    if (codePointLength(trimmedTitle) > TITLE_MAX) {
      fail(`The title must be ${TITLE_MAX} characters or fewer.`);
      return;
    }
    if (trimmedReason.length === 0) {
      fail("The reason cannot be empty.");
      return;
    }
    if (codePointLength(trimmedReason) > REASON_MAX) {
      fail(`The reason must be ${REASON_MAX.toLocaleString("en-GB")} characters or fewer.`);
      return;
    }

    if (dueAt.length === 0) {
      fail("Choose a date for this follow-up.");
      return;
    }
    if (dueAt > maxDueAt) {
      fail("Choose a date within the next year.");
      return;
    }

    setError(null);
    addFollowUp.mutate(
      {
        accountId,
        title: trimmedTitle,
        reason: trimmedReason,
        // A canonical ISO instant at the end of the calendar day the operator
        // selected, in the CRM's time zone, which keeps a same-day promise
        // future until close.
        dueAt: dueDateToIso(dueAt, timeZone),
      },
      {
        onSuccess: () => {
          onOpenChange(false);
        },
        onError: (mutationError) => {
          fail(
            mutationError instanceof Error
              ? mutationError.message
              : "The follow-up could not be saved.",
          );
        },
      },
    );
  }

  return (
    <FormSheet
      isOpen={open}
      onOpenChange={onOpenChange}
      title="Add a Follow-up"
      busy={addFollowUp.isPending}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={addFollowUp.isPending}
          >
            Cancel
          </Button>
          <Button onClick={submit} disabled={addFollowUp.isPending}>
            {addFollowUp.isPending ? "Saving…" : "Save follow-up"}
          </Button>
        </>
      }
    >
      <Input label="What needs doing" value={title} onChange={setTitle} />
      <Textarea label="Why" rows={3} value={reason} onChange={setReason} />
      <DateField label="Due date" value={dueAt} max={maxDueAt} onChange={setDueAt} />
      {error ? <FormError ref={errorRef}>{error}</FormError> : null}
    </FormSheet>
  );
}

/**
 * The pending follow-ups, soonest first.
 *
 * Several per customer: an agent can schedule two reminders side by side,
 * and one must not overwrite the other. Each row says who set it, when it is due and why; Complete
 * removes that one row and nothing else. There is no edit: a changed promise is
 * a new follow-up and a completed old one, which keeps the record honest.
 */

import { RiCalendarScheduleLine } from "@remixicon/react";

import { Button } from "@/components/base/buttons/button";
import { EmptyState, EventPill } from "@/components/page";
import { DetailSection, RecordItem, RecordList, RecordMeta } from "@/features/customer/parts";
import { useCompleteFollowUp } from "@/features/customer/use-customer";
import { formatDayAndTime } from "@/lib/format";
import { useTimeZone } from "@/lib/use-session";
import type { FollowUpView } from "@/lib/types";

const VIA: Record<FollowUpView["createdVia"], string> = {
  portal: "Set by You",
  agent: "Set by Your Agent",
};

export function FollowUps({
  accountId,
  followUps,
  onAdd,
}: {
  accountId: string;
  followUps: FollowUpView[];
  onAdd: () => void;
}) {
  const complete = useCompleteFollowUp();
  const timeZone = useTimeZone();

  return (
    <DetailSection
      label="Follow-ups"
      title="Follow-ups"
      count={followUps.length}
      action={
        <Button
          variant="secondary"
          size="small"
          leadingIcon={RiCalendarScheduleLine}
          onClick={onAdd}
          className="max-md:h-11"
        >
          Add Follow-up
        </Button>
      }
    >
      {followUps.length === 0 ? (
        <EmptyState title="Nothing scheduled" />
      ) : (
        <RecordList>
          {followUps.map((followUp) => {
            const pending =
              complete.isPending && complete.variables?.followUpId === followUp.followUpId;
            return (
              <RecordItem key={followUp.followUpId}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h3 data-sentence className="text-body-medium text-text-primary">
                    {followUp.title}
                  </h3>
                  <EventPill tone="outline">{VIA[followUp.createdVia]}</EventPill>
                </div>
                <p className="text-body-regular text-text-primary">{followUp.reason}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <RecordMeta>Due {formatDayAndTime(followUp.dueAt, timeZone)}</RecordMeta>
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={complete.isPending}
                    onClick={() =>
                      complete.mutate({ accountId, followUpId: followUp.followUpId })
                    }
                    className="max-md:h-11"
                  >
                    {pending ? "Completing…" : "Complete"}
                  </Button>
                </div>
              </RecordItem>
            );
          })}
        </RecordList>
      )}
    </DetailSection>
  );
}

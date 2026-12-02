/**
 * "Latest": the feed from `latest-feed.ts` with its All / Sign-ups /
 * Subscriptions filter. A row is one link to the customer.
 *
 * Rows link to `/customers/:id`: the customer screen has its own address and
 * Back. The filter is local state: coming back from a customer starts on All.
 *
 * Ten rows to start, then ten more per press, so an old account's sign-up
 * never pushes "Running by itself" off a phone screen.
 */

import { useId, useState } from "react";

import { Avatar } from "@/components/base/avatar/avatar";
import { Button } from "@/components/base/buttons/button";
import {
  EmptyState,
  EventPill,
  HairlineList,
  ListRow,
  SectionHeader,
  SegmentedFilter,
} from "@/components/page";
import { initialsFor } from "@/lib/format";
import { routes } from "@/lib/routes";
import { useTimeZone } from "@/lib/use-session";

import {
  FEED_FILTERS,
  filterFeed,
  whenLabel,
  type FeedEvent,
  type FeedFilter,
} from "./latest-feed";

export const LATEST_PAGE_SIZE = 10;

const EMPTY: Record<FeedFilter, string> = {
  all: "Nothing yet",
  signups: "No sign-ups yet",
  subscriptions: "No subscriptions yet",
};

export function LatestSection({ events, asOf }: { events: readonly FeedEvent[]; asOf: string }) {
  const titleId = useId();
  const timeZone = useTimeZone();
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [limit, setLimit] = useState(LATEST_PAGE_SIZE);

  const shown = filterFeed(events, filter);
  const visible = shown.slice(0, limit);
  const more = Math.min(LATEST_PAGE_SIZE, shown.length - visible.length);

  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
      <SectionHeader
        id={titleId}
        title="Latest"
        aside={
          <SegmentedFilter
            label="Show"
            options={FEED_FILTERS}
            value={filter}
            onChange={(next) => {
              setFilter(next);
              setLimit(LATEST_PAGE_SIZE);
            }}
          />
        }
      />

      {visible.length === 0 ? (
        <EmptyState title={EMPTY[filter]} />
      ) : (
        <HairlineList aria-labelledby={titleId}>
          {visible.map((event) => (
            <ListRow
              key={event.id}
              href={routes.customer(event.accountId)}
              leading={
                <Avatar
                  size="xl"
                  color={event.kind === "subscription" ? "paying" : "tray"}
                  initials={initialsFor(event.name)}
                  aria-hidden
                />
              }
              title={event.name}
              subtitle={event.email}
              phoneSubtitle={[event.pill, event.context].filter(Boolean).join(" · ")}
              pill={<EventPill tone={event.pillTone}>{event.pill}</EventPill>}
              context={event.context}
              meta={whenLabel(event.at, asOf, timeZone)}
            />
          ))}
        </HairlineList>
      )}

      {more > 0 ? (
        <Button
          variant="secondary"
          className="min-h-11 self-start md:min-h-9"
          onClick={() => setLimit((current) => current + LATEST_PAGE_SIZE)}
        >
          {`Show ${more} More`}
        </Button>
      ) : null}
    </section>
  );
}

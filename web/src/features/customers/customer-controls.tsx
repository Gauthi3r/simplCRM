/**
 * Search, filters and sort.
 *
 * Search stays on the surface because it is the control reached for most
 * often. The three option sets live behind one button, because laid out flat
 * they cost about 460px of height before a single customer appeared: on a
 * screen whose job is the list, the controls were pushing it off the top.
 *
 * The trigger carries a count of what is actually narrowing the list, so a
 * filtered list never looks like the whole book. Sort is deliberately excluded
 * from that count: reordering hides nothing, and counting it would make a
 * default-sorted list look filtered.
 *
 * Each option set is BoardUI's SegmentedControl (a React Aria radio group).
 * The three-option sets sit on one row; the four-option sets lay out two by
 * two, because four labels like "Last activity" do not fit one row of a
 * 358px phone popover. Segments are 44px tall on a phone for the thumb.
 */

import { RiEqualizer2Line, RiSearchLine } from "@remixicon/react";
import type { Key } from "react-aria-components";

import { Badge } from "@/components/base/badges/badge";
import { Button } from "@/components/base/buttons/button";
import { Divider } from "@/components/base/divider/divider";
import { Input } from "@/components/base/input/input";
import { Popover, PopoverTrigger } from "@/components/base/popover/popover";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import type { CustomerQuery } from "@/lib/types";
import { cx } from "@/utils/cx";

/** The server refuses a longer search (`MAX_QUERY_LENGTH` in the functions' list query). */
const SEARCH_MAX = 200;

const COMMERCIAL_OPTIONS = [
  { value: "all", label: "Any State" },
  { value: "trial", label: "Trial" },
  { value: "paying", label: "Paying" },
  { value: "lapsed", label: "Lapsed" },
] as const;

const HEALTH_OPTIONS = [
  { value: "all", label: "Any Health" },
  { value: "quiet", label: "Quiet" },
  { value: "dormant", label: "Dormant" },
] as const;

const SORT_OPTIONS = [
  { value: "attention", label: "Attention" },
  { value: "newest", label: "Newest" },
  { value: "activity", label: "Last Activity" },
  { value: "name", label: "Name" },
] as const;

/** How many filters are hiding rows. Sort reorders, so it does not count. */
export function narrowingCount(query: CustomerQuery): number {
  return [query.commercial, query.health].filter(
    (value) => value !== "all",
  ).length;
}

function FilterSet<T extends string>({
  id,
  title,
  options,
  value,
  onChange,
}: {
  id: string;
  title: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <p id={id} className="text-body-medium text-text-primary">
        {title}
      </p>
      <SegmentedControl
        aria-labelledby={id}
        selectedKeys={new Set<Key>([value])}
        onSelectionChange={(keys) => {
          const [next] = [...keys];
          const match = options.find((option) => option.value === next);
          if (match) onChange(match.value);
        }}
        className={cx("grid w-full", options.length === 4 ? "grid-cols-2" : "grid-cols-3")}
      >
        {options.map((option) => (
          <SegmentedControlItem key={option.value} id={option.value} className="max-md:min-h-11">
            {option.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
    </div>
  );
}

export function CustomerControls({
  query,
  inputValue,
  onInputChange,
  onQueryChange,
}: {
  query: CustomerQuery;
  inputValue: string;
  onInputChange: (value: string) => void;
  onQueryChange: (next: Partial<CustomerQuery>) => void;
}) {
  const active = narrowingCount(query);

  return (
    <div className="flex w-full items-center gap-2">
      <Input
        type="search"
        aria-label="Search customers"
        placeholder="Name, email or alias"
        maxLength={SEARCH_MAX}
        leadingIcon={RiSearchLine}
        value={inputValue}
        onChange={onInputChange}
        className="min-w-0 flex-1"
        fieldClassName="max-md:h-11"
      />

      <PopoverTrigger>
        <Button
          variant="secondary"
          leadingIcon={RiEqualizer2Line}
          className="shrink-0 max-md:h-11"
          // Named rather than labelled by its contents: the count badge would
          // otherwise read as part of the name.
          aria-label={active === 0 ? "Filters and sort" : `Filters and sort, ${active} active`}
        >
          Filters
          {active > 0 ? (
            <Badge className="ml-1.5 tabular-nums">{active}</Badge>
          ) : null}
        </Button>
        <Popover placement="bottom end" aria-label="Filters and sort" className="w-96">
          <div className="flex flex-col gap-4">
            <FilterSet
              id="commercial-label"
              title="Commercial"
              options={COMMERCIAL_OPTIONS}
              value={query.commercial}
              onChange={(commercial) => onQueryChange({ commercial })}
            />
            <FilterSet
              id="health-label"
              title="Product Health"
              options={HEALTH_OPTIONS}
              value={query.health}
              onChange={(health) => onQueryChange({ health })}
            />

            <Divider />

            <FilterSet
              id="sort-label"
              title="Sort"
              options={SORT_OPTIONS}
              value={query.sort}
              onChange={(sort) => onQueryChange({ sort })}
            />
          </div>
        </Popover>
      </PopoverTrigger>
    </div>
  );
}

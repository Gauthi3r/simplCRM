/**
 * A small one-of-several filter ("All, Sign-ups, Subscriptions"; "4 weeks,
 * 12 weeks, All time"; "Waiting, Answered, All"). BoardUI's SegmentedControl,
 * controlled, with the option ids typed.
 *
 *   <SegmentedFilter
 *     label="Show"
 *     value={filter}
 *     onChange={setFilter}
 *     options={[{ id: "all", label: "All" }, { id: "signups", label: "Sign-ups" }]}
 *   />
 *
 * `label` is the group's accessible name; it is not printed.
 */

import type { Key } from "react-aria-components";

import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";

export function SegmentedFilter<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <SegmentedControl
      aria-label={label}
      selectedKeys={new Set<Key>([value])}
      onSelectionChange={(keys) => {
        const [next] = [...keys];
        if (typeof next === "string" && options.some((o) => o.id === next)) {
          onChange(next as T);
        }
      }}
      className={className}
    >
      {options.map((option) => (
        <SegmentedControlItem key={option.id} id={option.id}>
          {option.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

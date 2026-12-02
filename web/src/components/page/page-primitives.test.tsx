import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import {
  ChartFrame,
  completePeriodsOnly,
  countPhrase,
  ErrorState,
  EventPill,
  HairlineList,
  ListRow,
  LoadingState,
  PageHeadline,
  SegmentedFilter,
  StatCard,
  TrayCard,
} from "@/components/page";

describe("PageHeadline", () => {
  it("reads as one h1 sentence, the secondary fact in tertiary grey", () => {
    render(
      <PageHeadline
        eyebrow="Tuesday 10 November"
        answer="3 new sign-ups since yesterday."
        secondary="2 customers are waiting for a reply."
      />,
    );

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent(
      "3 new sign-ups since yesterday. 2 customers are waiting for a reply.",
    );
    expect(within(heading).getByText(/2 customers/).className).toMatch(
      /text-text-tertiary/,
    );
  });
});

describe("countPhrase", () => {
  it("stays English at zero, one and many", () => {
    expect(countPhrase(0, "new sign-up", "new sign-ups", "No new sign-ups")).toBe(
      "No new sign-ups",
    );
    expect(countPhrase(0, "new sign-up", "new sign-ups")).toBe("0 new sign-ups");
    expect(countPhrase(1, "new sign-up", "new sign-ups")).toBe("1 new sign-up");
    expect(countPhrase(3, "new sign-up", "new sign-ups")).toBe("3 new sign-ups");
  });
});

describe("completePeriodsOnly", () => {
  it("drops the period under way and keeps the ones that have ended", () => {
    const weeks = [
      { key: "a", endsAt: "2026-11-02T00:00:00.000Z" },
      { key: "b", endsAt: "2026-11-09T00:00:00.000Z" },
      { key: "c", endsAt: "2026-11-16T00:00:00.000Z" },
    ];

    expect(
      completePeriodsOnly(weeks, "2026-11-10T09:00:00.000Z").map((w) => w.key),
    ).toEqual(["a", "b"]);
    // A period ending exactly now has ended.
    expect(
      completePeriodsOnly(weeks, "2026-11-09T00:00:00.000Z").map((w) => w.key),
    ).toEqual(["a", "b"]);
  });
});

describe("ChartFrame", () => {
  it("lists every plotted value for a screen reader and states the period under way", () => {
    render(
      <ChartFrame
        title="Sign-ups per complete week"
        valuesLabel="Sign-ups per complete week"
        values={[
          { label: "27 Oct", value: "4 sign-ups" },
          { label: "3 Nov", value: "6 sign-ups" },
        ]}
        inProgress="5 sign-ups. Not on the chart until the week is complete."
      >
        <div data-testid="chart" />
      </ChartFrame>,
    );

    const figure = screen.getByRole("figure");
    const list = within(figure).getByRole("list");
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "27 Oct: 4 sign-ups",
      "3 Nov: 6 sign-ups",
    ]);
    expect(figure).toHaveTextContent(/this week so far/i);
  });
});

describe("StatCard", () => {
  it("shows label, period, value and sub line, with the sparkline's values listed", () => {
    render(
      <StatCard
        label="New Sign-ups"
        period="7 days"
        value={14}
        sub="+4 on last week"
        subTone="positive"
        sparkline={{
          label: "Sign-ups per day",
          points: [
            { label: "Mon", value: 1 },
            { label: "Tue", value: 3 },
          ],
        }}
      />,
    );

    const card = screen.getByRole("region", { name: "New Sign-ups" });
    expect(card).toHaveTextContent("7 days");
    expect(card).toHaveTextContent("14");
    expect(within(card).getByText("+4 on last week").className).toMatch(/text-accent-600/);
    expect(within(card).getByText("Tue: 3")).toBeInTheDocument();
  });
});

describe("ListRow", () => {
  it("is one link when it has an href, inside a hairline list", () => {
    const memory = memoryLocation({ path: "/home" });
    render(
      <Router hook={memory.hook}>
        <HairlineList aria-label="Latest">
          <ListRow
            href="/customers/anna-wilson"
            title="Anna Wilson"
            subtitle="nadia@example.net"
            pill={<EventPill tone="paying">Subscribed</EventPill>}
            meta="08:42"
          />
        </HairlineList>
      </Router>,
    );

    const list = screen.getByRole("list", { name: "Latest" });
    const link = within(list).getByRole("link");
    expect(link).toHaveAttribute("href", "/customers/anna-wilson");
    expect(link).toHaveTextContent("Anna Wilson");
    expect(link.className).toMatch(/min-h-16/);
  });

  it("is one button when it has onPress", async () => {
    const onPress = vi.fn();
    render(
      <HairlineList aria-label="Rows">
        <ListRow title="Open me" onPress={onPress} />
      </HairlineList>,
    );

    await userEvent.setup().click(screen.getByRole("button", { name: /open me/i }));
    expect(onPress).toHaveBeenCalledOnce();
  });
});

function FilterHarness() {
  const [value, setValue] = useState<"all" | "signups">("all");
  return (
    <>
      <SegmentedFilter
        label="Show"
        value={value}
        onChange={setValue}
        options={[
          { id: "all", label: "All" },
          { id: "signups", label: "Sign-ups" },
        ]}
      />
      <output>{value}</output>
    </>
  );
}

describe("SegmentedFilter", () => {
  it("is controlled and reports the chosen id", async () => {
    render(<FilterHarness />);

    await userEvent.setup().click(screen.getByRole("radio", { name: "Sign-ups" }));
    expect(screen.getByRole("status")).toHaveTextContent("signups");
  });
});

describe("States and cards", () => {
  it("announces loading and errors, and labels a tray card by its title", () => {
    const retry = vi.fn();
    render(
      <>
        <LoadingState label="Loading Home" />
        <ErrorState title="Could not load Home" description="Try again." onRetry={retry} />
        <TrayCard title="Needs You" aside="4">
          <p>Row</p>
        </TrayCard>
      </>,
    );

    expect(screen.getByText("Loading Home").closest("[aria-busy]")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load Home.");
    expect(screen.getByRole("region", { name: "Needs You" })).toHaveTextContent("4");
  });
});

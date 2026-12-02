import { screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { PortalRequestError } from "@/lib/errors";
import type { PortalClient } from "@/lib/types";
import { renderPortal } from "@/test/render";

/*
 * The demo clock is 14:00 UTC on Wednesday 25 Nov 2026 (tests run in UTC), so
 * the week under way began on Monday 23 Nov. The catalogue has 40 customers,
 * 16 of them paying and 2 with a failed payment.
 */

async function signedInClient(scenario?: "empty") {
  const client = createFixturePortalClient();
  await client.signIn();
  if (scenario) await client.setFixtureScenario(scenario);
  return client;
}

async function renderGrowth(scenario?: "empty") {
  return renderPortal({ path: "/growth", client: await signedInClient(scenario) });
}

function region(name: RegExp | string) {
  return screen.getByRole("region", { name });
}

/** Open the info icon beside a title and return the tooltip it shows. */
async function infoFor(container: HTMLElement, title: string) {
  const user = userEvent.setup();
  await user.click(within(container).getByRole("button", { name: `About ${title}` }));
  return screen.findByRole("tooltip");
}

async function figureFor(title: RegExp) {
  // The title is printed and also names the hidden values list.
  const [first] = await screen.findAllByText(title);
  const figure = first?.closest("figure");
  if (!figure) throw new Error(`No chart titled ${String(title)}`);
  return figure;
}

describe("Growth", () => {
  it("opens with paying customers and the rate from complete cohorts, with no title row", async () => {
    await renderGrowth();

    const headline = await screen.findByRole("heading", { level: 1 });
    expect(headline).toHaveTextContent(
      /^16 paying customers\. \d+ of \d+ customers from the last 12 weeks paid within 21 days of signing up\.$/,
    );
    expect(screen.queryByRole("heading", { level: 1, name: /^growth$/i })).not.toBeInTheDocument();
  });

  it("switches range and counts all time by complete month", async () => {
    const user = userEvent.setup();
    await renderGrowth();
    await screen.findByRole("heading", { level: 1 });

    const all = screen.getByRole("radio", { name: "All Time" });
    await user.click(all);
    expect(all).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/customers paid within 21 days/);

    const activity = await figureFor(/per complete month/);
    expect(activity).toHaveTextContent("This Month So Far");
    const months = within(activity).getAllByRole("listitem").map((item) => item.textContent);
    expect(months.at(-1)).toMatch(/^October 2026: /);
  });

  it("plots complete weeks only and states the week under way", async () => {
    await renderGrowth();
    await screen.findByRole("heading", { level: 1 });

    const activity = await figureFor(/^Sign-ups and Subscriptions$/);
    const weeks = within(activity).getAllByRole("listitem").map((item) => item.textContent);
    expect(weeks).toHaveLength(12);
    expect(weeks.at(-1)).toMatch(/^Week of 16 Nov 2026: /);
    expect(activity).not.toHaveTextContent("Week of 23 Nov");
    expect(activity).toHaveTextContent(/This Week So Far\d+ sign-ups?, \d+ subscriptions?\./);
    // The reconciliation is behind the info icon, not on the card.
    expect(activity).not.toHaveTextContent("still on the books");
    expect(await infoFor(activity, "Sign-ups and Subscriptions")).toHaveTextContent(
      /^For accounts still on the books\./,
    );
  });

  it("draws the recorded paying series, ending yesterday, with Stripe's amount", async () => {
    await renderGrowth();
    const paying = await figureFor(/^Paying Customers$/);

    expect(paying).toHaveTextContent("2 in grace period");
    expect(await within(paying).findByText(/^\$[\d,]+ a month$/)).toBeInTheDocument();
    expect(await infoFor(paying, "Paying Customers")).toHaveTextContent(/^Recorded daily since /);
    const days = within(paying).getAllByRole("listitem").map((item) => item.textContent);
    expect(days.at(-1)).toMatch(/^24 Nov 2026: \d+$/);
    expect(paying).not.toHaveTextContent("25 Nov 2026");
  });

  it("falls back to cumulative first paid activations without a daily record", async () => {
    const base = await signedInClient();
    const client: PortalClient = {
      ...base,
      getGrowthHistory: async () => ({ asOf: "2026-11-25T14:00:00.000Z", days: [], truncated: false }),
    };
    renderPortal({ path: "/growth", client });

    const paying = await figureFor(/^Paying Customers$/);
    expect(await infoFor(paying, "Paying Customers")).toHaveTextContent(
      /^Cumulative first paid activations, by complete week\. It never goes down/,
    );
    expect(paying).not.toHaveTextContent(/Up \d|Down \d|cancelled/i);
  });

  it("shows the funnel for complete cohorts, with who is left out behind the info icon", async () => {
    await renderGrowth();
    await screen.findByRole("heading", { level: 1 });

    const funnel = region("From Sign-up to Paying");
    expect(funnel).not.toHaveTextContent("left out");
    expect(await infoFor(funnel, "From Sign-up to Paying")).toHaveTextContent(
      /^Customers who signed up in the last 12 weeks, in weeks whose 21 days are up\. \d+ newer customers are left out until their 21 days are up\./,
    );
    const rows = within(funnel).getAllByRole("listitem").map((row) => row.textContent ?? "");
    expect(rows[0]).toMatch(/^Signed up\d+$/);
    expect(rows[1]).toMatch(/^Started a trial\d+ · \d+%$/);
    expect(rows[2]).toMatch(/^Active by day 7\d+ · \d+%$/);
    expect(rows[3]).toMatch(/^Paid by day 21\d+ · \d+%$/);
  });

  it("lists sources in the range, with what the column means", async () => {
    await renderGrowth();
    await screen.findByRole("heading", { level: 1 });

    const sources = region("Where Sign-ups Come From");
    expect(await infoFor(sources, "Where Sign-ups Come From")).toHaveTextContent(
      "From the source field on each customer's profile. Unknown means none was recorded.",
    );
    expect(within(sources).getByRole("row", { name: /^search/ })).toBeInTheDocument();
  });

  it("keeps product activity, the breakdowns and the totals", async () => {
    await renderGrowth();
    await screen.findByRole("heading", { level: 1 });

    const activity = await figureFor(/^Product Activity$/);
    const rows = within(activity).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatch(/^Active in the last day: \d+ customers?$/);
    expect(activity).not.toHaveTextContent(/quiet|dormant/i);

    expect(region("Commercial State")).toHaveTextContent("Grace period2 · 5%");
    expect(region("Product Health")).not.toHaveTextContent("Not tracked");

    const totals = region("Totals");
    expect(within(totals).getByRole("region", { name: "Accounts" })).toHaveTextContent("40");
    for (const label of ["Paying", "On Trial", "Lapsed"]) {
      expect(within(totals).getByRole("region", { name: label })).toBeInTheDocument();
    }
    expect(within(totals).getByRole("region", { name: "Active" })).toHaveTextContent(/\d/);
    expect(within(totals).getByRole("region", { name: "Active" })).not.toHaveTextContent("Not tracked");
  });

  it("shows Active as Not tracked when the daily record has no activity source, never zero", async () => {
    const base = await signedInClient();
    const client: PortalClient = {
      ...base,
      getGrowthHistory: async () => {
        const history = await base.getGrowthHistory();
        for (const day of history.days) {
          day.activeAccounts = null;
        }
        return history;
      },
    };
    renderPortal({ path: "/growth", client });
    await screen.findByRole("heading", { level: 1 });

    const active = await within(region("Totals")).findByRole("region", { name: "Active" });
    await within(active).findByText("Not tracked");
    expect(active).not.toHaveTextContent(/\d/);
  });

  it("implies no change in a total outside the daily record", async () => {
    const base = await signedInClient();
    const client: PortalClient = {
      ...base,
      getGrowthHistory: async () => ({ asOf: "2026-11-25T14:00:00.000Z", days: [], truncated: false }),
    };
    renderPortal({ path: "/growth", client });
    await within(await figureFor(/^Paying Customers$/)).findAllByRole("listitem");

    expect(screen.queryByText(/[+−-]\d+ (this|last|in) /i)).not.toBeInTheDocument();
    expect(screen.queryByText(/vs\.? (last|previous)/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/%\s*(up|down)/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/cancelled in/i)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/[–—]/);
  });

  it("offers retry after a load error", async () => {
    const base = await signedInClient();
    const client: PortalClient = {
      ...base,
      listCustomers: async () => {
        throw new PortalRequestError("The customer list could not be read.");
      },
    };
    renderPortal({ path: "/growth", client });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/growth could not be loaded/i);
    expect(within(alert).getByRole("button", { name: /^retry$/i })).toBeInTheDocument();
  });

  it("stays true at zero on an empty CRM", async () => {
    await renderGrowth("empty");

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "No paying customers right now. No customer signed up in the last 12 weeks.",
    );
    const activity = await figureFor(/per complete week/);
    expect(within(activity).getAllByRole("listitem")).toHaveLength(12);
    expect(activity).toHaveTextContent("This Week So Far0 sign-ups, 0 subscriptions.");
    expect(region("From Sign-up to Paying")).toHaveTextContent("No customer signed up in the last 12 weeks.");
    expect(region("Where Sign-ups Come From")).toHaveTextContent("No sign-ups in this range.");
    expect(within(region("Totals")).getByRole("region", { name: "Accounts" })).toHaveTextContent("0");
  });
});

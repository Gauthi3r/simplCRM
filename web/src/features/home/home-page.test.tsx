import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { PortalRequestError } from "@/lib/errors";
import { renderPortal } from "@/test/render";
import type { PortalClient } from "@/lib/types";

async function signedInClient(scenario?: "empty" | "error" | "offline") {
  const client = createFixturePortalClient();
  await client.signIn();
  if (scenario) await client.setFixtureScenario(scenario);
  return client;
}

async function renderHome(client?: PortalClient) {
  return renderPortal({ path: "/home", client: client ?? (await signedInClient()) });
}

function headline() {
  return screen.findByRole("heading", { level: 1, name: /since yesterday/i });
}

function region(name: RegExp) {
  return screen.getByRole("region", { name });
}

describe("Home", () => {
  it("opens with the sentence, then the four stat cards", async () => {
    await renderHome();

    // The demo clock is Wednesday 25 November, 14:00 UTC. Since Tuesday 00:00:
    // Lotte, Maya and one unnamed sign-up; Eva started paying yesterday.
    const sentence = await headline();
    expect(sentence).toHaveTextContent("3 new sign-ups and 1 new subscription since yesterday.");
    expect(screen.getByText("Wednesday 25 November")).toBeInTheDocument();
    await waitFor(() => {
      expect(sentence).toHaveTextContent(/customers need you\.$/);
    });

    for (const label of [/new sign-ups/i, /new subscriptions/i, /paying customers/i, /trials ending/i]) {
      expect(screen.getByRole("region", { name: label })).toBeInTheDocument();
    }
    expect(region(/paying customers/i)).toHaveTextContent("16");
    await waitFor(() => {
      expect(region(/paying customers/i)).toHaveTextContent(/\$[\d,]+ a month · 2 failing/);
    });
    expect(region(/trials ending/i)).toHaveTextContent("4");

    // The sparkline's values are on the page for anyone who cannot see it.
    expect(screen.getByText("Sign-ups per day, last 7 complete days")).toBeInTheDocument();
  });

  it("shows the failing count without an amount until the revenue has been computed", async () => {
    const base = await signedInClient();
    await renderHome({ ...base, getRevenueStatus: async () => ({ asOf: "2026-11-25T14:00:00.000Z", revenue: null }) });
    await headline();

    expect(region(/paying customers/i)).toHaveTextContent("2 failing");
    expect(region(/paying customers/i)).not.toHaveTextContent("a month");
  });

  it("lists the latest events newest first, each opening the customer", async () => {
    await renderHome();
    await headline();

    const latest = screen.getByRole("list", { name: /^latest$/i });
    const links = within(latest).getAllByRole("link");
    expect(links).toHaveLength(10);
    expect(links[0]).toHaveAttribute("href", "/customers/maya-singh");
    expect(latest).toHaveTextContent("Subscribed · $29");
  });

  it("filters Latest to subscriptions", async () => {
    const user = userEvent.setup();
    await renderHome();
    await headline();

    await user.click(screen.getByRole("radio", { name: "Subscriptions" }));
    const latest = screen.getByRole("list", { name: /^latest$/i });
    expect(within(latest).queryByText("Signed Up")).not.toBeInTheDocument();
    expect(within(latest).getAllByText(/^Subscribed/).length).toBeGreaterThan(0);
  });

  it("puts payments, overdue follow-ups, quiet payers and trials in Needs you", async () => {
    await renderHome();
    await headline();

    const needsYou = region(/needs you/i);
    await waitFor(() => {
      expect(needsYou).toHaveTextContent(/payment failed/i);
    });
    const titles = within(needsYou)
      .getAllByRole("link")
      .map((link) => link.textContent ?? "");
    expect(titles[0]).toMatch(/^Payment failed/);
    expect(titles.some((title) => title.startsWith("Gone quiet"))).toBe(true);
    expect(titles.some((title) => title.startsWith("Trial ends in 2 days"))).toBe(true);
  });

  it("shows one line per source, all healthy", async () => {
    await renderHome();
    await headline();

    const running = screen.getByRole("list", { name: /running by itself/i });
    await waitFor(() => {
      expect(running).toHaveTextContent("Woken at 09:00 with 5 customers");
    });
    expect(running).toHaveTextContent("Firebase");
    expect(running).toHaveTextContent("40 records");
    expect(running).toHaveTextContent("Stripe");
    expect(region(/running by itself/i)).toHaveTextContent("All healthy");
  });

  it("calls every line unknown when the status cannot be read, and keeps the rest", async () => {
    const base = await signedInClient();
    const client: PortalClient = {
      ...base,
      getStatus: async () => {
        throw new PortalRequestError("Status could not be read.");
      },
    };
    await renderHome(client);
    await headline();

    const running = screen.getByRole("list", { name: /running by itself/i });
    await waitFor(() => {
      expect(within(running).getAllByText("Unknown, it could not be read")).toHaveLength(3);
    });
    expect(screen.getByRole("list", { name: /^latest$/i })).toBeInTheDocument();
  });

  it("keeps the figures when the Today view fails, with Retry in Needs you", async () => {
    const user = userEvent.setup();
    const base = await signedInClient();
    let fail = true;
    const client: PortalClient = {
      ...base,
      getToday: async () => {
        if (fail) {
          fail = false;
          throw new PortalRequestError("Today's work could not be loaded.");
        }
        return base.getToday();
      },
    };
    await renderHome(client);
    await headline();

    const needsYou = region(/needs you/i);
    expect(await within(needsYou).findByRole("alert")).toHaveTextContent(/could not be loaded/i);
    expect(screen.getByRole("list", { name: /^latest$/i })).toBeInTheDocument();

    await user.click(within(needsYou).getByRole("button", { name: /retry/i }));
    await waitFor(() => {
      expect(needsYou).toHaveTextContent(/payment failed/i);
    });
  });

  it("shows Retry when the customer list fails, then recovers", async () => {
    const user = userEvent.setup();
    const base = await signedInClient();
    let fail = true;
    const client: PortalClient = {
      ...base,
      listCustomers: async (query) => {
        if (fail) {
          fail = false;
          throw new PortalRequestError("The customer list could not be loaded.");
        }
        return base.listCustomers(query);
      },
    };
    await renderHome(client);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/home could not be loaded/i);
    await user.click(within(alert).getByRole("button", { name: /retry/i }));
    expect(await headline()).toBeInTheDocument();
  });

  it("says what is true when there is nothing at all", async () => {
    await renderHome(await signedInClient("empty"));
    const sentence = await headline();

    await waitFor(() => {
      expect(sentence).toHaveTextContent(
        "No new sign-ups or subscriptions since yesterday. Nobody needs you today.",
      );
    });
    expect(region(/new sign-ups/i)).toHaveTextContent("Same as last week");
    expect(region(/trials ending/i)).toHaveTextContent("None in the next 7 days");
    expect(screen.getByText("Nothing yet")).toBeInTheDocument();
    expect(region(/needs you/i)).toHaveTextContent("Nothing needs you right now.");
  });

  it("shows the loading state until the customer list arrives", async () => {
    const base = await signedInClient();
    await renderHome({ ...base, listCustomers: () => new Promise(() => {}) });

    expect(await screen.findByText("Loading Home")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("shows the figures while Needs you is still checking", async () => {
    const base = await signedInClient();
    await renderHome({ ...base, getToday: () => new Promise(() => {}) });

    await headline();
    expect(region(/needs you/i)).toHaveTextContent("Checking what needs you");
    expect(region(/needs you/i)).not.toHaveTextContent("Nothing needs you");
  });

  it("hands an offline load to the offline page", async () => {
    const harness = await renderHome(await signedInClient("offline"));

    await waitFor(() => {
      expect(harness.history.at(-1)).toContain("/offline");
    });
    expect(screen.queryByRole("list", { name: /^latest$/i })).not.toBeInTheDocument();
  });

  it("shows no freshness strip and no em or en dash", async () => {
    await renderHome();
    await headline();

    expect(screen.queryByText(/last refreshed/i)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/[–—]/);
  });
});

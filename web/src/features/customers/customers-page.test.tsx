import { act, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { portalKeys } from "@/lib/query-client";
import { renderPortal } from "@/test/render";
import { smallBookClient } from "@/test/small-book";
import { DEFAULT_CUSTOMER_QUERY } from "@/lib/routes";

async function renderCustomers(path = "/customers") {
  return renderPortal({ path, client: await smallBookClient() });
}

async function rowNames() {
  const list = await screen.findByRole("list", { name: /customers/i });
  return within(list)
    .getAllByRole("listitem")
    .map((row) => within(row).getByRole("heading", { level: 3 }).textContent);
}

/**
 * Open the filter popover.
 *
 * The option sets sit behind one button, so a test that clicks a filter has
 * to open it first.
 */
async function openFilters(user: ReturnType<typeof userEvent.setup>) {
  // Idempotent: the popover stays open after a selection, so clicking the
  // trigger again would close it and take the next option with it.
  if (screen.queryByRole("radio", { name: /^any state$/i })) {
    return;
  }
  await user.click(screen.getByRole("button", { name: /filters and sort/i }));
  await screen.findByRole("radio", { name: /^any state$/i });
}

describe("Customers", () => {
  it("searches by name, current email and alias", async () => {
    const user = userEvent.setup();
    await renderCustomers();
    await screen.findByRole("list", { name: /customers/i });

    const search = screen.getByRole("searchbox", { name: /search customers/i });

    await user.type(search, "tomas");
    await waitFor(async () => {
      expect(await rowNames()).toEqual(["Tomás Ferreira"]);
    });

    await user.clear(search);
    await user.type(search, "hello@quietfox");
    await waitFor(async () => {
      expect(await rowNames()).toEqual(["hello@quietfox.example.net"]);
    });

    await user.clear(search);
    await user.type(search, "studio-haddad");
    await waitFor(async () => {
      expect(await rowNames()).toEqual(["Nadia Haddad"]);
    });
  }, 15_000);

  it("combines trial and quiet filters", async () => {
    const user = userEvent.setup();
    await renderCustomers();
    await screen.findByRole("list", { name: /customers/i });

    await openFilters(user);
    await user.click(screen.getByRole("radio", { name: /^trial$/i }));
    await user.click(screen.getByRole("radio", { name: /^quiet$/i }));

    await waitFor(async () => {
      expect(await rowNames()).toEqual(["Inés García"]);
    });
  });

  it("treats Lapsed as grace period plus lapsed", async () => {
    const user = userEvent.setup();
    await renderCustomers();
    await screen.findByRole("list", { name: /customers/i });

    await openFilters(user);
    await user.click(screen.getByRole("radio", { name: /^lapsed$/i }));

    await waitFor(async () => {
      expect(await rowNames()).toEqual(["Yusuf Demir", "Victor Dubois"]);
    });
  });

  it("sorts by Attention, Newest, Last activity and Name", async () => {
    const user = userEvent.setup();
    await renderCustomers();
    await screen.findByRole("list", { name: /customers/i });

    // Attention flattens the attention groups onto one account: an overdue
    // follow-up first, then a dormant payer, then trials ending.
    expect((await rowNames()).slice(0, 4)).toEqual([
      "Yusuf Demir",
      "Marit Solberg",
      "Inés García",
      "Tomás Ferreira",
    ]);

    await openFilters(user);
    await user.click(screen.getByRole("radio", { name: /^name$/i }));
    await waitFor(async () => {
      const names = await rowNames();
      expect(names).toEqual(
        [...names].toSorted((a, b) =>
          (a ?? "").toLowerCase() < (b ?? "").toLowerCase() ? -1 : 1,
        ),
      );
    });

    await openFilters(user);
    await user.click(screen.getByRole("radio", { name: /^newest$/i }));
    await waitFor(async () => {
      expect((await rowNames())[0]).toBe("Maya Singh");
    });

    await openFilters(user);
    await user.click(screen.getByRole("radio", { name: /^last activity$/i }));
    await waitFor(async () => {
      expect((await rowNames())[0]).toBe("Nadia Haddad");
    });
  });

  it("stores filters and sort in the URL", async () => {
    const user = userEvent.setup();
    const harness = await renderCustomers();
    await screen.findByRole("list", { name: /customers/i });

    await openFilters(user);
    await user.click(screen.getByRole("radio", { name: /^dormant$/i }));
    await user.click(screen.getByRole("radio", { name: /^name$/i }));

    await waitFor(() => {
      const last = harness.history.at(-1) ?? "";
      expect(last).toContain("health=dormant");
      expect(last).toContain("sort=name");
    });
  });

  it("restores filters and sort from the URL", async () => {
    const user = userEvent.setup();
    await renderCustomers("/customers?commercial=paying&health=dormant");

    await waitFor(async () => {
      expect(await rowNames()).toEqual(["Marit Solberg"]);
    });

    // The trigger reports how many filters are narrowing the list, so a
    // filtered list never looks like the whole book.
    expect(
      screen.getByRole("button", { name: /filters and sort, 2 active/i }),
    ).toBeInTheDocument();

    await openFilters(user);
    expect(screen.getByRole("radio", { name: /^dormant$/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("ignores invalid URL values and falls back to defaults", async () => {
    await renderCustomers("/customers?health=hacker&sort=nonsense");

    const names = await rowNames();
    expect(names).toHaveLength(8);
    expect(names[0]).toBe("Yusuf Demir");
  });

  it("renders a mobile list instead of a table", async () => {
    await renderCustomers();

    expect(
      await screen.findByRole("list", { name: /customers/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  });

  it("uses the current email when display name is absent", async () => {
    await renderCustomers();

    expect(await rowNames()).toContain("hello@quietfox.example.net");
  });

  it("shows a no-results state with Clear filters", async () => {
    const user = userEvent.setup();
    await renderCustomers();
    await screen.findByRole("list", { name: /customers/i });

    await user.type(
      screen.getByRole("searchbox", { name: /search customers/i }),
      "nobody-matches-this",
    );

    const clear = await screen.findByRole("button", { name: /clear filters/i });
    expect(
      await screen.findByRole("heading", { name: /no customers match/i }),
    ).toBeInTheDocument();

    await user.click(clear);
    await waitFor(async () => {
      expect((await rowNames()).length).toBeGreaterThan(1);
    });
  });

  it("shows selected detail beside the list at desktop width", async () => {
    renderPortal({ path: "/customers/ines-garcia", client: await smallBookClient(), width: 1280 });

    expect(
      await screen.findByRole("list", { name: /customers/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { level: 2, name: /inés garcía/i }),
    ).toBeInTheDocument();
  });

  it("writes the debounced search to the URL and clears it again", async () => {
    const user = userEvent.setup();
    const harness = await renderCustomers();
    await screen.findByRole("list", { name: /customers/i });

    const search = screen.getByRole("searchbox", { name: /search customers/i });
    await user.type(search, "maya");

    expect(search).toHaveValue("maya");

    await waitFor(() => {
      expect(harness.history.at(-1)).toContain("q=maya");
    });
    await waitFor(async () => {
      expect(await rowNames()).toEqual(["Maya Singh"]);
    });

    await user.clear(search);
    await waitFor(() => {
      expect(harness.history.at(-1)).not.toContain("q=");
    });
    await waitFor(async () => {
      expect((await rowNames()).length).toBeGreaterThan(1);
    });
  });

  it("carries the canonical query on every customer link", async () => {
    await renderCustomers("/customers?health=quiet&sort=name&q=a");
    const list = await screen.findByRole("list", { name: /customers/i });

    for (const link of within(list).getAllByRole("link")) {
      const href = link.getAttribute("href") ?? "";
      expect(href).toContain("health=quiet");
      expect(href).toContain("sort=name");
      expect(href).toContain("q=a");
    }
  });

  it("returns to the same filtered list from mobile Back", async () => {
    const user = userEvent.setup();
    const client = await smallBookClient();
    const harness = renderPortal({
      path: "/customers?commercial=lapsed",
      client,
      width: 393,
    });

    const list = await screen.findByRole("list", { name: /customers/i });
    await user.click(within(list).getByRole("link", { name: /victor dubois/i }));

    await waitFor(() => {
      expect(harness.history.at(-1)).toContain("/customers/victor-dubois");
    });
    expect(harness.history.at(-1)).toContain("commercial=lapsed");

    await user.click(await screen.findByRole("link", { name: /^back$/i }));

    await waitFor(() => {
      expect(harness.history.at(-1)).toBe("/customers?commercial=lapsed");
    });
    expect(
      await screen.findByRole("list", { name: /customers/i }),
    ).toBeInTheDocument();
  });

  it("drops a selected customer only once new results exclude it", async () => {
    const user = userEvent.setup();
    const client = await smallBookClient();
    const harness = renderPortal({
      path: "/customers/ines-garcia",
      client,
      width: 1280,
    });

    expect(
      await screen.findByRole("heading", { level: 2, name: /inés garcía/i }),
    ).toBeInTheDocument();

    await openFilters(user);
    await user.click(screen.getByRole("radio", { name: /^lapsed$/i }));

    await waitFor(() => {
      expect(harness.history.at(-1)).toBe("/customers?commercial=lapsed");
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { level: 2, name: /inés garcía/i }),
      ).not.toBeInTheDocument();
    });
    await openFilters(user);
    expect(screen.getByRole("radio", { name: /^lapsed$/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(await rowNames()).toEqual(["Yusuf Demir", "Victor Dubois"]);
  });

  it("keeps a selected customer while stale cached results are being replaced", async () => {
    const client = await smallBookClient();

    const lapsedQuery = {
      ...DEFAULT_CUSTOMER_QUERY,
      commercial: "lapsed" as const,
    };

    const harness = renderPortal({
      path: "/customers",
      client,
      width: 1280,
    });
    await screen.findByRole("list", { name: /customers/i });

    harness.queryClient.setQueryData(portalKeys.customers(lapsedQuery), {
      asOf: "2026-11-25T14:00:00.000Z",
      query: lapsedQuery,
      customers: [],
    });

    harness.navigate("/customers/victor-dubois?commercial=lapsed");

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(
      harness.queryClient.getQueryState(portalKeys.customers(lapsedQuery))
        ?.fetchStatus,
    ).toBe("fetching");
    expect(harness.history.at(-1)).toBe(
      "/customers/victor-dubois?commercial=lapsed",
    );

    expect(
      await screen.findByRole("heading", { level: 2, name: /victor dubois/i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        harness.queryClient.getQueryState(portalKeys.customers(lapsedQuery))
          ?.fetchStatus,
      ).toBe("idle");
    });
    expect(harness.history.at(-1)).toBe(
      "/customers/victor-dubois?commercial=lapsed",
    );
  });

  it("keeps a selected customer that survives the new filter", async () => {
    const user = userEvent.setup();
    const client = await smallBookClient();
    const harness = renderPortal({
      path: "/customers/victor-dubois",
      client,
      width: 1280,
    });

    await screen.findByRole("heading", { level: 2, name: /victor dubois/i });

    await openFilters(user);
    await user.click(screen.getByRole("radio", { name: /^lapsed$/i }));

    await waitFor(() => {
      expect(harness.history.at(-1)).toContain("commercial=lapsed");
    });
    expect(harness.history.at(-1)).toContain("/customers/victor-dubois");
    expect(
      screen.getByRole("heading", { level: 2, name: /victor dubois/i }),
    ).toBeInTheDocument();
  });

  it("shows commercial state, health and plan on each row, without follow-ups", async () => {
    await renderCustomers();

    const list = await screen.findByRole("list", { name: /customers/i });
    const rows = within(list).getAllByRole("listitem");

    const marit = rows.find((row) => row.textContent?.includes("Marit Solberg"))!;
    expect(marit).toHaveTextContent(/dormant/i);
    expect(marit).toHaveTextContent(/paying/i);
    expect(marit).toHaveTextContent("$79");

    expect(list).not.toHaveTextContent(/follow-up/i);
  });

  it("opens with a sentence built from the list it shows", async () => {
    const client = createFixturePortalClient(undefined, { signedIn: true });
    const all = (await client.listCustomers(DEFAULT_CUSTOMER_QUERY)).customers;
    const paying = all.filter((c) => c.commercialState === "paying").length;
    const trial = all.filter((c) => c.commercialState === "trial").length;
    renderPortal({ path: "/customers", client });

    const headline = await screen.findByRole("heading", {
      level: 1,
      name: new RegExp(`^${all.length} customers\\.`),
    });
    expect(headline).toHaveTextContent(`${paying} paying, ${trial} on trial.`);
    expect(screen.queryByRole("heading", { level: 1, name: /^customers$/i })).not
      .toBeInTheDocument();
  });

  it("says what the filters left, and stays true when they leave nothing", async () => {
    const user = userEvent.setup();
    await renderCustomers("/customers?commercial=lapsed");

    expect(
      await screen.findByRole("heading", { level: 1, name: /2 customers match\./i }),
    ).toHaveTextContent("None paying or on trial.");

    await user.type(
      screen.getByRole("searchbox", { name: /search customers/i }),
      "nobody-matches-this",
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "No customers match." }),
    ).toBeInTheDocument();
    // The search box survives the empty result it produced.
    expect(screen.getByRole("searchbox", { name: /search customers/i })).toBeInTheDocument();
  });

  it("says when the book is empty", async () => {
    const client = createFixturePortalClient();
    await client.signIn();
    await client.setFixtureScenario("empty");
    renderPortal({ path: "/customers", client });

    expect(
      await screen.findByRole("heading", { level: 1, name: "No customers yet." }),
    ).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: /search customers/i })).toBeInTheDocument();
  });
});

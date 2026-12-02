import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { portalKeys, SIGNED_OUT_SESSION } from "@/lib/query-client";
import { renderPortal } from "@/test/render";

async function signedIn(path: string, width?: number) {
  const client = createFixturePortalClient();
  await client.signIn();
  return renderPortal({ path, client, width });
}

async function findNav() {
  return screen.findByRole("navigation", { name: /sections/i });
}

/** The fixed element around the nav pill, where the phone visibility lives. */
function navWrapper(nav: HTMLElement): HTMLElement {
  const wrapper = nav.parentElement;
  if (!wrapper) throw new Error("nav has no wrapper");
  return wrapper;
}

describe("Floating nav", () => {
  it("shows the three destinations in order, and nothing else", async () => {
    await signedIn("/home");

    const nav = await findNav();
    // Exact and ordered: Settings and Connect live in the avatar menu.
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.getAttribute("aria-label")),
    ).toEqual(["Home", "Growth", "Customers"]);
    expect(
      within(nav).getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual(["/home", "/growth", "/customers"]);
  });

  it.each([
    ["/home", "Home"],
    ["/growth", "Growth"],
    ["/customers", "Customers"],
    ["/customers/marit-solberg", "Customers"],
  ])("marks only the current destination on %s", async (path, label) => {
    await signedIn(path);

    const nav = await findNav();
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");

    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAccessibleName(label);
  });

  it("marks nothing in the nav on Settings, which the avatar menu opens", async () => {
    await signedIn("/settings");

    const nav = await findNav();
    expect(
      within(nav)
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page"),
    ).toHaveLength(0);
  });

  // 44px is the smallest target Apple's guidance stands behind, and on a phone
  // this bar is driven by a thumb. Asserted rather than left to review because
  // a styling pass is exactly what shaves it off. Desktop may go to 36px
  // (`md:min-h-9`), which is a pointer size.
  it("gives every nav target at least 44px on a phone", async () => {
    await signedIn("/home", 393);

    const nav = await findNav();
    for (const link of within(nav).getAllByRole("link")) {
      expect(link.className).toMatch(/(^|\s)min-h-11(\s|$)/);
      expect(link.className).toMatch(/(^|\s)min-w-11(\s|$)/);
    }
    expect(
      screen.getByRole("button", { name: /account menu/i }).className,
    ).toMatch(/(^|\s)size-11(\s|$)/);
  });

  it("shows only the active label below 1024px and every label above", async () => {
    await signedIn("/growth");

    const nav = await findNav();
    for (const link of within(nav).getAllByRole("link")) {
      const label = within(link).getByText(link.getAttribute("aria-label") ?? "");
      if (link.getAttribute("aria-current") === "page") {
        expect(label.className).not.toMatch(/max-lg:hidden/);
      } else {
        expect(label.className).toMatch(/max-lg:hidden/);
      }
    }
  });

  it("sits at the bottom on a phone and at the top from 768px", async () => {
    await signedIn("/home");

    const wrapper = navWrapper(await findNav());
    expect(wrapper.className).toMatch(/(^|\s)fixed(\s|$)/);
    expect(wrapper.className).toMatch(/(^|\s)bottom-0(\s|$)/);
    expect(wrapper.className).toMatch(/md:top-6/);
    // Above the home indicator, not under it.
    expect(wrapper.className).toMatch(/safe-area-inset-bottom/);
  });
});

describe("Routes", () => {
  it.each([
    ["/", "/home"],
    ["/sign-in", "/home"],
  ])("redirects %s to %s", async (from, to) => {
    const harness = await signedIn(from);

    await waitFor(() => {
      expect(harness.history.at(-1)).toBe(to);
    });
    await findNav();
  });

  it.each([
    ["/home", /since yesterday/i],
    ["/growth", /paying customer/i],
    ["/customers", /customers/i],
    ["/settings", /settings/i],
    ["/connect", /connect/i],
  ])("renders %s inside the shell", async (path, heading) => {
    await signedIn(path);

    expect(
      await screen.findByRole("heading", { level: 1, name: heading }),
    ).toBeInTheDocument();
    expect(await findNav()).toBeInTheDocument();
  });
});

describe("Nav hidden on phones when a route asks", () => {
  it.each(["/home", "/growth", "/customers/marit-solberg", "/settings"])(
    "keeps the nav on %s",
    async (path) => {
      await signedIn(path, 393);

      const wrapper = navWrapper(await findNav());
      expect(wrapper).not.toHaveAttribute("data-nav-hidden-on-phone");
      expect(wrapper.className).not.toMatch(/max-md:hidden/);
    },
  );
});

describe("Wordmark and avatar row", () => {
  it("shows the wordmark and avatar on Home on a phone", async () => {
    await signedIn("/home", 393);

    const header = await screen.findByRole("banner");
    expect(header).toHaveAttribute("data-brand-on-phone", "true");
    expect(header.className).not.toMatch(/max-md:hidden/);
    expect(
      within(header).getByRole("link", { name: /simplcrm, home/i }),
    ).toHaveAttribute("href", "/home");
  });

  it("keeps the row to desktop on other screens", async () => {
    const client = createFixturePortalClient();
    await client.signIn();
    renderPortal({ path: "/customers", client, width: 393, fixtureMode: false });

    const header = await screen.findByRole("banner");
    expect(header.className).toMatch(/max-md:hidden/);
  });

  it("keeps only the fixture Demo button in the row on a phone", async () => {
    await signedIn("/customers", 393);

    const header = await screen.findByRole("banner");
    expect(header.className).not.toMatch(/max-md:hidden/);
    expect(within(header).getByRole("button", { name: /^demo$/i })).toBeInTheDocument();
    expect(
      within(header).getByRole("link", { name: /simplcrm, home/i }).className,
    ).toMatch(/max-md:hidden/);
    expect(
      within(header).getByRole("button", { name: /account menu/i }).className,
    ).toMatch(/max-md:hidden/);
    // One Demo button, not one per row.
    expect(screen.getAllByRole("button", { name: /^demo$/i })).toHaveLength(1);
  });
});

/** A header's classes that apply from 768px, in a stable order. */
function desktopClasses(className: string): string {
  return className
    .split(/\s+/)
    .filter((name) => name !== "" && !name.startsWith("max-md:"))
    .toSorted()
    .join(" ");
}

/** The shell's header on a route at 1440px, unmounted after reading it. */
async function headerClassesOn(path: string): Promise<string> {
  const view = await signedIn(path, 1440);
  // The shell's header is the first in the document; a conversation pane
  // has its own further down.
  const [header] = await screen.findAllByRole("banner");
  if (header === undefined) throw new Error(`${path}: no header`);
  const classes = header.className;
  view.unmount();
  return classes;
}

describe("The top row sits still across routes", () => {
  // Switching between a page that scrolls and one that does not must not move
  // the wordmark. The scrollbar gutter is pinned in config/layout-rules.test.ts.
  it("gives the header the same desktop layout on every route, and it never shrinks", async () => {
    const paths = ["/home", "/growth", "/customers", "/customers/marit-solberg", "/settings"];
    // One route at a time: each render needs the document to itself.
    const classes = await paths.reduce<Promise<string[]>>(
      async (done, path) => [...(await done), await headerClassesOn(path)],
      Promise.resolve([]),
    );
    for (const className of classes) {
      expect(className).toMatch(/(^|\s)shrink-0(\s|$)/);
    }
    const seen = new Set(classes.map(desktopClasses));
    expect([...seen]).toHaveLength(1);
  });
});

describe("Avatar menu", () => {
  it("offers Settings, Connected agents and Sign out", async () => {
    const user = userEvent.setup();
    await signedIn("/home");

    await user.click(await screen.findByRole("button", { name: /account menu/i }));
    const menu = await screen.findByRole("menu", { name: /account/i });
    const items = within(menu).getAllByRole("menuitem");

    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Settings",
      "Connected Agents",
      "Sign Out",
    ]);
    expect(items[0]).toHaveAttribute("href", "/settings");
    expect(items[1]).toHaveAttribute("href", "/connect");
  });

  it("opens Settings from the menu", async () => {
    const user = userEvent.setup();
    const harness = await signedIn("/home");

    await user.click(await screen.findByRole("button", { name: /account menu/i }));
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", {
        name: /settings/i,
      }),
    );

    await waitFor(() => {
      expect(harness.history.at(-1)).toBe("/settings");
    });
    expect(
      await screen.findByRole("region", { name: /app status/i }),
    ).toBeInTheDocument();
  });

  it("signs out from the menu and clears every customer payload", async () => {
    const user = userEvent.setup();
    const harness = await signedIn("/home");
    harness.queryClient.setQueryData(
      portalKeys.customer("marit-solberg"),
      await harness.client.getCustomer("marit-solberg"),
    );

    await user.click(await screen.findByRole("button", { name: /account menu/i }));
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", {
        name: /sign out/i,
      }),
    );

    expect(
      await screen.findByRole("button", { name: /continue with google/i }),
    ).toBeInTheDocument();
    expect(harness.queryClient.getQueryData(portalKeys.session)).toEqual(
      SIGNED_OUT_SESSION,
    );
    expect(
      harness.queryClient.getQueryData(portalKeys.customer("marit-solberg")),
    ).toBeUndefined();
  });
});

describe("Shell", () => {
  it("shows a back link on customer detail", async () => {
    await signedIn("/customers/marit-solberg");

    const back = await screen.findByRole("link", { name: /^back$/i });
    expect(back).toHaveAttribute("href", "/customers");
  });

  it("moves focus to the main content from the skip link", async () => {
    const user = userEvent.setup();
    await signedIn("/home");

    const skip = await screen.findByRole("link", { name: /skip to content/i });
    await user.click(skip);

    await waitFor(() => {
      expect(screen.getByRole("main")).toHaveFocus();
    });
  });

  it("keeps the skip link out of the way until it is focused", async () => {
    const user = userEvent.setup();
    await signedIn("/home");

    const skip = await screen.findByRole("link", { name: /skip to content/i });
    expect(skip.className).toBe("sr-only");
    expect(skip).not.toHaveAttribute("aria-hidden");

    await user.tab();
    await waitFor(() => {
      expect(skip).toHaveFocus();
    });
    await waitFor(() => {
      expect(skip.className).not.toBe("sr-only");
    });

    await user.tab();
    await waitFor(() => {
      expect(skip.className).toBe("sr-only");
    });
  });
});

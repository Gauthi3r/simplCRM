import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { PortalRequestError } from "@/lib/errors";
import { renderPortal } from "@/test/render";
import type { PortalClient } from "@/lib/types";

async function renderCustomer(path = "/customers/marit-solberg") {
  const client = createFixturePortalClient();
  await client.signIn();
  return renderPortal({ path, client });
}

describe("Customer detail", () => {
  it("shows identity, state badges and dates", async () => {
    await renderCustomer();

    // Standing alone on a phone the customer's name is the page heading.
    expect(
      await screen.findByRole("heading", { level: 1, name: /marit solberg/i }),
    ).toBeInTheDocument();

    const identity = within(
      screen.getByRole("region", { name: /customer identity/i }),
    );
    expect(identity.getByText("marit@solberg.example.org")).toBeInTheDocument();
    expect(identity.getByText("Paying")).toBeInTheDocument();
    expect(identity.getByText("Dormant")).toBeInTheDocument();
    expect(identity.getByText("Team, $79 a month")).toBeInTheDocument();
    expect(identity.getByText("search")).toBeInTheDocument();
  });

  it("shows no warning, timeline or open-work section", async () => {
    await renderCustomer();
    await screen.findByRole("region", { name: /customer identity/i });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /timeline/i })).not
      .toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /open work/i })).not
      .toBeInTheDocument();
  });

  it("offers a plain mailto link with only the recipient", async () => {
    await renderCustomer();

    const email = await screen.findByRole("link", { name: /^email$/i });
    expect(email).toHaveAttribute("href", "mailto:marit@solberg.example.org");
  });

  it("offers no link for an address that could carry extra headers", async () => {
    const base = createFixturePortalClient(undefined, { signedIn: true });
    const hostile: PortalClient = {
      ...base,
      getCustomer: async (accountId: string) => {
        const detail = await base.getCustomer(accountId);
        return {
          ...detail,
          account: { ...detail.account, currentEmail: "a@example.com?bcc=b@example.org" },
        };
      },
    };
    renderPortal({ path: "/customers/marit-solberg", client: hostile });
    await screen.findByRole("region", { name: /customer identity/i });

    expect(screen.queryByRole("link", { name: /^email$/i })).not.toBeInTheDocument();
  });

  it("says why there is nothing to write to when an account has no email", async () => {
    const base = createFixturePortalClient();
    await base.signIn();

    // `currentEmail` is a projection of a nullable Auth field, so this is a
    // real shape rather than a hypothetical one. No fixture account has it,
    // because the branch is about the absence rather than about a customer.
    const noEmail: PortalClient = {
      ...base,
      getCustomer: async (accountId: string) => {
        const detail = await base.getCustomer(accountId);
        return {
          ...detail,
          account: { ...detail.account, currentEmail: null, emailAliases: [] },
        };
      },
    };

    renderPortal({ path: "/customers/maya-singh", client: noEmail });
    await screen.findByRole("region", { name: /customer identity/i });

    expect(screen.queryByRole("link", { name: /^email$/i })).not
      .toBeInTheDocument();
    expect(screen.getByText(/no email on the account/i)).toBeInTheDocument();
  });

  it("lists immutable notes newest first with no edit or delete control", async () => {
    await renderCustomer("/customers/nadia-haddad");

    const notes = await screen.findByRole("region", { name: /notes/i });
    const items = within(notes).getAllByRole("listitem");

    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/accountant's format/i);
    expect(items[1]).toHaveTextContent(/team plan/i);

    for (const label of [/^edit$/i, /^delete$/i]) {
      expect(within(notes).queryByRole("button", { name: label })).not
        .toBeInTheDocument();
    }
  });

  it("shows an empty notes state", async () => {
    await renderCustomer("/customers/maya-singh");

    const notes = await screen.findByRole("region", { name: /notes/i });
    expect(within(notes).getByText("No notes yet")).toBeInTheDocument();
  });

  it("adds one trimmed note to the top of the list", async () => {
    const user = userEvent.setup();
    await renderCustomer();
    await screen.findByRole("region", { name: /notes/i });

    await user.click(screen.getByRole("button", { name: /add note/i }));
    const sheet = await screen.findByRole("dialog", { name: /add a note/i });

    await user.type(
      within(sheet).getByLabelText(/note/i),
      "   Called about the renewal.   ",
    );
    await user.click(within(sheet).getByRole("button", { name: /save note/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /add a note/i })).not
        .toBeInTheDocument();
    });

    const notes = await screen.findByRole("region", { name: /notes/i });
    const items = within(notes).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Called about the renewal.");
  });

  it("accepts a note at the server's 4,000-code-point limit", async () => {
    const user = userEvent.setup();
    await renderCustomer();
    await screen.findByRole("region", { name: /notes/i });

    await user.click(screen.getByRole("button", { name: /add note/i }));
    const sheet = await screen.findByRole("dialog", { name: /add a note/i });
    fireEvent.change(within(sheet).getByLabelText(/note/i), {
      target: { value: "😀".repeat(4000) },
    });

    await user.click(within(sheet).getByRole("button", { name: /save note/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /add a note/i })).not.toBeInTheDocument();
    });
  });

  it("keeps a rejected note in the sheet", async () => {
    const user = userEvent.setup();
    await renderCustomer();
    await screen.findByRole("region", { name: /notes/i });

    await user.click(screen.getByRole("button", { name: /add note/i }));
    const sheet = await screen.findByRole("dialog", { name: /add a note/i });

    await user.type(within(sheet).getByLabelText(/note/i), "    ");
    await user.click(within(sheet).getByRole("button", { name: /save note/i }));

    expect(
      await within(sheet).findByText(/note cannot be empty/i),
    ).toBeInTheDocument();
  });

  it("lists the pending follow-ups and completes one by its own id", async () => {
    const user = userEvent.setup();
    await renderCustomer();

    const followUps = await screen.findByRole("region", { name: /^follow-ups$/i });
    const items = within(followUps).getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(/call marit about her team's plans/i);
    expect(items[0]).toHaveTextContent(/set by you/i);

    await user.click(within(items[0]!).getByRole("button", { name: /^complete$/i }));

    expect(
      await within(followUps).findByText("Nothing scheduled"),
    ).toBeInTheDocument();
  });

  it("adds a follow-up beside the existing one", async () => {
    const user = userEvent.setup();
    await renderCustomer();
    await screen.findByRole("region", { name: /^follow-ups$/i });

    await user.click(screen.getByRole("button", { name: /add follow-up/i }));
    const sheet = await screen.findByRole("dialog", { name: /add a follow-up/i });
    await user.type(within(sheet).getByLabelText(/what needs doing/i), "Send the quote");
    await user.type(within(sheet).getByLabelText(/^why$/i), "Asked on the phone");
    await user.click(within(sheet).getByRole("button", { name: /save follow-up/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /add a follow-up/i })).not.toBeInTheDocument();
    });
    const followUps = screen.getByRole("region", { name: /^follow-ups$/i });
    expect(within(followUps).getAllByRole("listitem")).toHaveLength(2);
  });

  it("removes sheet content from the document when a sheet closes", async () => {
    const user = userEvent.setup();
    await renderCustomer("/customers/nadia-haddad");
    await screen.findByRole("region", { name: /notes/i });

    expect(document.querySelectorAll("[data-slot=form-sheet]")).toHaveLength(
      0,
    );

    await user.click(screen.getByRole("button", { name: /add note/i }));
    await screen.findByRole("dialog", { name: /add a note/i });
    expect(document.querySelectorAll("[data-slot=form-sheet]")).toHaveLength(
      1,
    );

    await user.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => {
      expect(
        document.querySelectorAll("[data-slot=form-sheet]"),
      ).toHaveLength(0);
    });
  });

  it("returns focus to the control that opened a sheet", async () => {
    const user = userEvent.setup();
    await renderCustomer("/customers/nadia-haddad");
    await screen.findByRole("region", { name: /notes/i });

    const addNote = screen.getByRole("button", { name: /add note/i });
    await user.click(addNote);
    await screen.findByRole("dialog", { name: /add a note/i });

    await user.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => {
      expect(addNote).toHaveFocus();
    });
  });


  it("shows a retryable error rather than not found for a recoverable failure", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    await base.signIn();

    let failNext = true;
    const flaky: PortalClient = {
      ...base,
      getCustomer: async (accountId: string) => {
        if (failNext) {
          failNext = false;
          throw new PortalRequestError("The projection is being rebuilt.");
        }
        return base.getCustomer(accountId);
      },
    };

    renderPortal({ path: "/customers/marit-solberg", client: flaky });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/projection is being rebuilt/i);
    expect(screen.queryByText(/customer not found/i)).not.toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: /retry/i }));

    expect(
      await screen.findByRole("heading", { level: 1, name: /marit solberg/i }),
    ).toBeInTheDocument();
  });

  it("shows a not-found state for an unknown account", async () => {
    await renderCustomer("/customers/does-not-exist");

    expect(await screen.findByText("Customer not found")).toBeInTheDocument();
  });

  it("keeps the list filters on Back without carrying sheet state", async () => {
    const harness = await renderCustomer(
      "/customers/marit-solberg?commercial=paying&sort=name",
    );

    const back = await screen.findByRole("link", { name: /^back$/i });
    const href = back.getAttribute("href") ?? "";

    expect(href).toContain("/customers");
    expect(href).toContain("commercial=paying");
    expect(href).toContain("sort=name");
    expect(href).not.toContain("timeline");
    expect(harness.history.at(-1)).toContain("/customers/marit-solberg");
  });

  it("shows where onboarding stalled, derived from evidence", async () => {
    await renderCustomer("/customers/maya-singh");

    const trail = await screen.findByRole("region", { name: /onboarding/i });
    const steps = within(trail).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "Done: Signed up25 Nov 2026",
      "Next: Used the productNo activity recorded yet",
      "Not yet: Started a trialNo trial started",
      "Not yet: Started payingNot paying yet",
    ]);

    const current = within(trail).getByText(/used the product/i).closest("li");
    expect(current).toHaveAttribute("aria-current", "step");
    // The trail states what has and has not happened. It never grades it.
    expect(trail).not.toHaveTextContent(/overdue|late|behind|stuck/i);
  });

  it("keeps a sheet open when something it opened is tapped, and closes it on the backdrop", async () => {
    const user = userEvent.setup();
    await renderCustomer();
    await screen.findByRole("region", { name: /notes/i });

    await user.click(screen.getByRole("button", { name: /add note/i }));
    await screen.findByRole("dialog", { name: /add a note/i });

    // A select's list is drawn outside the sheet, in the page. A tap there
    // used to count as a tap outside and closed the form mid-entry.
    const elsewhere = document.createElement("div");
    document.body.append(elsewhere);
    fireEvent.pointerDown(elsewhere, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(elsewhere, { button: 0, pointerId: 1 });
    fireEvent.click(elsewhere);
    expect(screen.getByRole("dialog", { name: /add a note/i })).toBeInTheDocument();
    elsewhere.remove();

    const backdrop = document.querySelector("[data-slot=form-sheet]")!.parentElement!;
    fireEvent.pointerDown(backdrop, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(backdrop, { button: 0, pointerId: 1 });
    fireEvent.click(backdrop);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /add a note/i })).not.toBeInTheDocument();
    });
  });
});

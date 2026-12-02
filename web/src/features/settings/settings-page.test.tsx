import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { canGoBackInApp } from "@/features/settings/back-link";
import { freshnessSentence } from "@/features/settings/settings-page";
import { createFixturePortalClient } from "@/fixtures/client";
import { PortalRequestError } from "@/lib/errors";
import { renderPortal } from "@/test/render";
import type { PortalClient } from "@/lib/types";

async function renderSettings(client?: PortalClient) {
  const portal = client ?? createFixturePortalClient();
  await portal.signIn();
  return renderPortal({ path: "/settings", client: portal });
}

describe("Settings", () => {
  it("shows the app build, the projection status and the time zone", async () => {
    await renderSettings();

    const status = await screen.findByRole("region", { name: /app status/i });
    const terms = within(status)
      .getAllByRole("term")
      .map((node) => node.textContent);

    expect(terms).toEqual([
      "Version",
      "Build time",
      "Customer records",
      "Not updated for a day",
      "Latest update",
      "Time zone",
    ]);
    expect(status).toHaveTextContent("0.1.0 (demo)");
    expect(status).toHaveTextContent("25 Nov 2026, 08:30");
    expect(status).toHaveTextContent("UTC");
    expect(within(status).getByText("40")).toBeInTheDocument();
  });

  it("says which sources feed the records and when the agent is woken", async () => {
    await renderSettings();

    const sources = await screen.findByRole("region", { name: /^sources$/i });
    expect(sources).toHaveTextContent("Plans and paymentsStripe");
    expect(sources).toHaveTextContent("Product activityFirestore");
    expect(sources).toHaveTextContent("Morning wake-up09:00 every day");
  });

  it("says Not tracked for a source that is not connected, never zero", async () => {
    const base = createFixturePortalClient(undefined, { signedIn: true });
    const client: PortalClient = {
      ...base,
      getStatus: async () => ({
        ...(await base.getStatus()),
        sources: [
          { source: "firebase_auth", status: "connected", covers: "Every user." },
          { source: "activity", status: "not_connected", covers: "No activity source is configured." },
          { source: "stripe", status: "not_connected", covers: "Stripe is not connected." },
        ],
      }),
    };
    renderPortal({ path: "/settings", client });

    const sources = await screen.findByRole("region", { name: /^sources$/i });
    expect(sources).toHaveTextContent("Plans and paymentsNot tracked");
    expect(sources).toHaveTextContent("Product activityNot tracked");
  });

  it("names no secret", async () => {
    await renderSettings();
    await screen.findByRole("region", { name: /app status/i });

    for (const secret of [
      /api[_ ]?key/i,
      /secret/i,
      /token/i,
      /client[_ ]?id/i,
      /refresh/i,
      /crmadmin/i,
    ]) {
      expect(screen.queryByText(secret)).not.toBeInTheDocument();
    }
  });

  it("lists the connected agents by the name each gave", async () => {
    await renderSettings();

    const agents = await screen.findByRole("list", { name: "Connected agents list" });
    const rows = within(agents).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Claude");
    expect(rows[0]).toHaveTextContent(/last used/);
    expect(rows[1]).toHaveTextContent("Cursor");
  });

  it("revokes an agent only after a second, explicit press", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    const revoked: string[] = [];
    const client: PortalClient = {
      ...base,
      revokeConnection: async (grantId) => {
        revoked.push(grantId);
        return base.revokeConnection(grantId);
      },
    };
    await renderSettings(client);

    await user.click(await screen.findByRole("button", { name: "Revoke Cursor" }));
    const confirm = screen.getByRole("group", { name: "Confirm revoking Cursor" });
    expect(confirm).toHaveTextContent("Cursor loses access to the CRM at once.");
    expect(revoked).toEqual([]);

    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /confirm revoking/i })).not.toBeInTheDocument();
    expect(revoked).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Revoke Cursor" }));
    await user.click(screen.getByRole("button", { name: "Revoke Access" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Revoke Cursor" })).not.toBeInTheDocument());
    expect(revoked).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Revoke Claude" })).toBeInTheDocument();
  });

  it("says plainly when no agent is connected", async () => {
    const base = createFixturePortalClient();
    const client: PortalClient = {
      ...base,
      listConnections: async () => ({ asOf: "2026-11-25T14:00:00.000Z", connections: [], truncated: false }),
    };
    await renderSettings(client);

    expect(await screen.findByText(/No agent is connected/)).toBeInTheDocument();
  });

  it("offers Sign out", async () => {
    await renderSettings();

    expect(
      await screen.findByRole("button", { name: /sign out/i }),
    ).toBeInTheDocument();
  });

  it("shows a retryable error when the status read fails", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    await base.signIn();

    let failNext = true;
    const flaky: PortalClient = {
      ...base,
      getSettings: async () => {
        if (failNext) {
          failNext = false;
          throw new PortalRequestError("Projection status is unavailable.");
        }
        return base.getSettings();
      },
    };

    renderPortal({ path: "/settings", client: flaky });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/projection status is unavailable/i);

    await user.click(within(alert).getByRole("button", { name: /retry/i }));

    await waitFor(() => {
      expect(
        screen.getByRole("region", { name: /app status/i }),
      ).toBeInTheDocument();
    });
  });

  it("opens with how fresh the customer records are", async () => {
    await renderSettings();

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "All 40 customer records were updated in the last day.",
      }),
    ).toBeInTheDocument();
  });
});

describe("freshnessSentence", () => {
  it("stays true at zero and one", () => {
    expect(freshnessSentence(0, 0)).toBe("No customer records yet.");
    expect(freshnessSentence(1, 0)).toBe("The one customer record was updated in the last day.");
    expect(freshnessSentence(1, 1)).toBe(
      "1 of 1 customer record has not been updated for over a day.",
    );
    expect(freshnessSentence(8, 0)).toBe("All 8 customer records were updated in the last day.");
    expect(freshnessSentence(8, 3)).toBe(
      "3 of 8 customer records have not been updated for over a day.",
    );
  });
});

function fake(canGoBack: boolean, length: number): Window {
  return { navigation: { canGoBack }, history: { length } } as unknown as Window;
}

function legacy(length: number): Window {
  return { history: { length } } as unknown as Window;
}

describe("Back from Settings", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is a link to Home that goes Home when there is nothing to go back to", async () => {
    const user = userEvent.setup();
    const harness = await renderSettings();

    const back = await screen.findByRole("link", { name: /^back$/i });
    expect(back).toHaveAttribute("href", "/home");

    const historyBack = vi.spyOn(window.history, "back").mockImplementation(() => {});
    vi.spyOn(window.history, "length", "get").mockReturnValue(1);
    await user.click(back);

    await waitFor(() => {
      expect(harness.history.at(-1)).toBe("/home");
    });
    expect(historyBack).not.toHaveBeenCalled();
  });

  it("goes back in history to where the menu was opened", async () => {
    const user = userEvent.setup();
    const harness = await renderSettings();

    const historyBack = vi.spyOn(window.history, "back").mockImplementation(() => {});
    vi.spyOn(window.history, "length", "get").mockReturnValue(3);
    await user.click(await screen.findByRole("link", { name: /^back$/i }));

    expect(historyBack).toHaveBeenCalledTimes(1);
    expect(harness.history.at(-1)).toBe("/settings");
  });

  it("trusts the Navigation API over the history length where the browser has it", () => {
    // Arrived from another site: history has entries, none of them ours.
    expect(canGoBackInApp(fake(false, 4))).toBe(false);
    expect(canGoBackInApp(fake(true, 2))).toBe(true);
    expect(canGoBackInApp(legacy(1))).toBe(false);
    expect(canGoBackInApp(legacy(2))).toBe(true);
  });
});

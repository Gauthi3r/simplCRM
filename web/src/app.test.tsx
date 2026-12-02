import { userEvent } from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { PortalRequestError } from "@/lib/errors";
import { portalKeys, SIGNED_OUT_SESSION } from "@/lib/query-client";
import { renderPortal } from "@/test/render";
import type { PortalClient } from "@/lib/types";

describe("App routing and authentication", () => {
  it("shows one Google action while signed out", async () => {
    renderPortal({ path: "/home" });

    const button = await screen.findByRole("button", {
      name: /continue with google/i,
    });
    expect(button).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /continue with google/i }),
    ).toHaveLength(1);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("routes sign-in to Home", async () => {
    const user = userEvent.setup();
    renderPortal({ path: "/home" });

    await user.click(
      await screen.findByRole("button", { name: /continue with google/i }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: /since yesterday/i }),
    ).toBeInTheDocument();
  });

  it("clears cached customer data on sign-out", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();

    const harness = renderPortal({ path: "/settings", client });
    harness.queryClient.setQueryData(
      portalKeys.customer("marit-solberg"),
      await harness.client.getCustomer("marit-solberg"),
    );
    expect(harness.queryClient.getQueryCache().getAll().length).toBeGreaterThan(
      0,
    );

    await user.click(await screen.findByRole("button", { name: /sign out/i }));

    // The session entry is re-seeded on purpose; what must not survive is any
    // customer payload.
    await waitFor(() => {
      expect(
        harness.queryClient.getQueryData(portalKeys.customer("marit-solberg")),
      ).toBeUndefined();
    });
    expect(harness.queryClient.getQueryData(portalKeys.session)).toEqual(
      SIGNED_OUT_SESSION,
    );
    expect(
      harness.queryClient
        .getQueryCache()
        .getAll()
        .filter((entry) => entry.queryKey[1] !== "session")
        .map((entry) => JSON.stringify(entry.queryKey)),
    ).toEqual([]);
    expect(harness.queryClient.getQueryData(portalKeys.today)).toBeUndefined();
    expect(
      await screen.findByRole("button", { name: /continue with google/i }),
    ).toBeInTheDocument();
  });

  it("offers Retry rather than sign-in when the session read fails recoverably", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    await base.signIn();

    let failNext = true;
    const flaky: PortalClient = {
      ...base,
      getSession: async () => {
        if (failNext) {
          failNext = false;
          throw new PortalRequestError("The session service is restarting.");
        }
        return base.getSession();
      },
    };

    renderPortal({ path: "/home", client: flaky });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/session service is restarting/i);

    // Being unable to read the session is not the same as being signed out,
    // and offering the Google button here invites a pointless second sign-in.
    expect(
      screen.queryByRole("button", { name: /continue with google/i }),
    ).not.toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: /retry/i }));

    expect(
      await screen.findByRole("heading", { level: 1, name: /since yesterday/i }),
    ).toBeInTheDocument();
  });

  it("lets a persisted denied Google session sign out and choose another account", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    await base.signIn();
    let denied = true;
    let releaseSignOut: (() => void) | undefined;
    const signOutPending = new Promise<void>((resolve) => {
      releaseSignOut = resolve;
    });

    const deniedSession: PortalClient = {
      ...base,
      getSession: async () => {
        if (denied) {
          throw new PortalRequestError("This account does not have access to the CRM.");
        }
        return base.getSession();
      },
      signOut: async () => {
        await signOutPending;
        await base.signOut();
        denied = false;
      },
    };

    const harness = renderPortal({ path: "/home", client: deniedSession });
    await screen.findByRole("alert");
    harness.queryClient.setQueryData(
      portalKeys.customer("marit-solberg"),
      await harness.client.getCustomer("marit-solberg"),
    );

    await user.click(
      screen.getByRole("button", { name: /choose another account/i }),
    );

    expect(
      screen.getByRole("button", { name: /signing out/i }),
    ).toBeDisabled();
    expect(
      harness.queryClient.getQueryData(portalKeys.customer("marit-solberg")),
    ).toBeDefined();

    releaseSignOut?.();

    await waitFor(() => {
      expect(
        harness.queryClient.getQueryData(portalKeys.customer("marit-solberg")),
      ).toBeUndefined();
    });
    expect(
      await screen.findByRole("button", { name: /continue with google/i }),
    ).toBeInTheDocument();
  });

  it("keeps the denied-session escape available when Firebase sign-out fails", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    await base.signIn();

    const deniedSession: PortalClient = {
      ...base,
      getSession: async () => {
        throw new PortalRequestError("This account does not have access to the CRM.");
      },
      signOut: async () => {
        throw new PortalRequestError("raw Firebase failure");
      },
    };

    renderPortal({ path: "/home", client: deniedSession });
    await screen.findByRole("alert");
    await user.click(
      screen.getByRole("button", { name: /choose another account/i }),
    );

    expect(await screen.findByText(/could not sign out/i)).toBeInTheDocument();
    expect(screen.queryByText(/raw Firebase failure/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /choose another account/i }),
    ).toBeEnabled();
  });

  it("still shows sign-in once the session resolves as signed out", async () => {
    renderPortal({ path: "/home" });

    expect(
      await screen.findByRole("button", { name: /continue with google/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("opens the customer from a Home row", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();

    const harness = renderPortal({ path: "/home", client });
    const latest = await screen.findByRole("list", { name: /^latest$/i });

    // Home's feed is a glance, not a long list to keep a place in, so a row
    // is one link to the customer screen, which has its own Back.
    await user.click(within(latest).getByRole("link", { name: /eva novák.*subscribed/i }));
    await waitFor(() => {
      expect(harness.history.at(-1)).toBe("/customers/eva-novak");
    });
  });

  it("clears cached customer data when a background session refetch fails", async () => {
    const base = createFixturePortalClient();
    await base.signIn();

    let failSession = false;
    const flaky: PortalClient = {
      ...base,
      getSession: async () => {
        if (failSession) {
          throw new PortalRequestError("The session service is down.");
        }
        return base.getSession();
      },
    };

    const harness = renderPortal({ path: "/home", client: flaky });

    // A good session first, so customer data legitimately reaches the cache.
    await screen.findByRole("heading", { level: 1, name: /since yesterday/i });
    expect(harness.queryClient.getQueryData(portalKeys.today)).toBeDefined();
    harness.queryClient.setQueryData(
      portalKeys.customer("marit-solberg"),
      await harness.client.getCustomer("marit-solberg"),
    );

    failSession = true;
    await harness.queryClient.refetchQueries({ queryKey: portalKeys.session });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /session service is down/i,
      );
    });

    // React Query keeps the last good payload alongside the error, so the
    // session still reads as signed in. That is the trap: the gate cannot use
    // `data.signedIn` alone to decide whether records may stay in memory.
    const sessionState = harness.queryClient.getQueryState(portalKeys.session);
    expect(sessionState?.status).toBe("error");
    expect(
      (sessionState?.data as { signedIn?: boolean } | undefined)?.signedIn,
    ).toBe(true);

    // No signed-in session can be proven, so nothing customer-shaped may stay.
    await waitFor(() => {
      expect(
        harness.queryClient
          .getQueryCache()
          .getAll()
          .filter((entry) => entry.queryKey[1] !== "session")
          .map((entry) => JSON.stringify(entry.queryKey)),
      ).toEqual([]);
    });
    expect(
      screen.queryByRole("button", { name: /continue with google/i }),
    ).not.toBeInTheDocument();
  });

  it("keeps customer data across a background session refetch that succeeds", async () => {
    const client = createFixturePortalClient();
    await client.signIn();

    const harness = renderPortal({ path: "/home", client });
    await screen.findByRole("heading", { level: 1, name: /since yesterday/i });

    await harness.queryClient.refetchQueries({ queryKey: portalKeys.session });

    // The other half of the rule: a healthy refetch must not wipe the cache,
    // or every background session check would cost a full reload.
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1, name: /since yesterday/i })).toBeInTheDocument();
    });
    expect(harness.queryClient.getQueryData(portalKeys.today)).toBeDefined();
  });

  it("keeps fixture controls out of a non-fixture app render", async () => {
    const client = createFixturePortalClient();
    await client.signIn();

    renderPortal({ path: "/home", client, fixtureMode: false });

    await screen.findByRole("heading", { level: 1, name: /since yesterday/i });
    expect(screen.queryByRole("button", { name: /^demo$/i })).not
      .toBeInTheDocument();
  });

  it("restores canonical fixture data on reset", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();
    await client.completeFollowUp("yusuf-demir", "fu-yusuf-card");

    renderPortal({ path: "/home", client, fixtureMode: true });
    await screen.findByRole("heading", { level: 1, name: /since yesterday/i });

    expect(
      (await client.getToday()).needsYou.some(
        (item) => item.kind === "follow_up" && item.accountId === "yusuf-demir",
      ),
    ).toBe(false);

    await user.click(screen.getByRole("button", { name: /^demo$/i }));
    await user.click(
      within(
        await screen.findByRole("dialog", { name: /demo controls/i }),
      ).getByRole("button", { name: /reset demo data/i }),
    );

    await waitFor(async () => {
      const view = await client.getToday();
      expect(
        view.needsYou.some(
          (item) =>
            item.kind === "follow_up" && item.accountId === "yusuf-demir",
        ),
      ).toBe(true);
    });
  });

  it("resets the fixture and returns to Home", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();

    renderPortal({ path: "/settings", client, fixtureMode: true });

    await user.click(await screen.findByRole("button", { name: /^demo$/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /reset demo data/i }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: /since yesterday/i }),
    ).toBeInTheDocument();
  });

  it("shows a not-found state for an unknown route", async () => {
    const client = createFixturePortalClient();
    await client.signIn();

    renderPortal({ path: "/nope", client });

    expect(
      await screen.findByRole("heading", { name: /page not found/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("/nope")).not.toBeInTheDocument();
  });

  it("has no email composer route", async () => {
    const client = createFixturePortalClient();
    await client.signIn();

    renderPortal({ path: "/customers/marit-solberg/email", client });

    expect(
      await screen.findByRole("heading", { name: /page not found/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^send$/i })).not
      .toBeInTheDocument();
  });
});

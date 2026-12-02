import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { createFixturePortalClient } from "@/fixtures/client";
import { OfflinePage } from "@/features/system/offline-page";
import { PortalOfflineError } from "@/lib/errors";
import { PortalClientProvider } from "@/lib/portal-client";
import { createQueryClient, portalKeys } from "@/lib/query-client";
import { renderPortal } from "@/test/render";
import type { PortalClient } from "@/lib/types";

describe("System states", () => {
  it("routes Offline scenario to the offline page without customer content", async () => {
    const client = createFixturePortalClient();
    await client.signIn();
    const harness = renderPortal({ path: "/home", client });
    await screen.findByRole("heading", { level: 1, name: /since yesterday/i });

    await client.setFixtureScenario("offline");
    await harness.queryClient.invalidateQueries({ queryKey: portalKeys.all });

    await waitFor(() => {
      expect(harness.history.at(-1)).toContain("/offline");
    });
    expect(harness.history.at(-1)).toContain("return=%2Fhome");
    expect(
      await screen.findByRole("heading", { name: /no connection/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/maya@singh\.example\.org/i)).not.toBeInTheDocument();
    expect(
      harness.queryClient.getQueryData(portalKeys.today),
    ).toBeUndefined();
  });

  it("retries from offline after Normal scenario is restored", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();
    await client.setFixtureScenario("offline");
    const harness = renderPortal({ path: "/offline", client });

    await user.click(await screen.findByRole("button", { name: /^retry$/i }));
    expect(
      await screen.findByText(/still no connection/i),
    ).toBeInTheDocument();

    await client.setFixtureScenario("normal");
    await user.click(screen.getByRole("button", { name: /^retry$/i }));

    await waitFor(() => {
      expect(harness.history.at(-1)).toBe("/home");
    });
    expect(await screen.findByRole("heading", { level: 1, name: /since yesterday/i })).toBeInTheDocument();
  });

  it("returns from offline to the validated route it came from", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();
    const harness = renderPortal({ path: "/settings", client });

    await screen.findByRole("region", { name: /app status/i });

    await client.setFixtureScenario("offline");
    await harness.queryClient.invalidateQueries({ queryKey: portalKeys.all });

    await waitFor(() => {
      expect(harness.history.at(-1)).toContain("/offline");
    });
    expect(harness.history.at(-1)).toContain("return=%2Fsettings");

    await client.setFixtureScenario("normal");
    await user.click(await screen.findByRole("button", { name: /^retry$/i }));

    await waitFor(() => {
      expect(harness.history.at(-1)).toBe("/settings");
    });
  });

  it.each([
    ["an absolute external URL", "https://evil.example/steal"],
    ["a protocol-relative host", "//evil.example"],
    ["a scheme", "javascript:alert(1)"],
    ["a malformed path", "not-a-path"],
    ["a recursive offline path", "/offline"],
    ["a backslash host", "/\\evil.example"],
    ["a backslash escape", "/\\/evil.example"],
    ["a recursive path with a fragment", "/offline#loop"],
    ["a recursive path with a query", "/offline?again=1"],
    ["a recursive path with a trailing slash", "/offline/"],
    ["a leading carriage return", "\r/home"],
    ["a trailing line feed", "/home\n"],
    ["an embedded newline", "/cust\nomers"],
    ["a bare fragment", "#loop"],
    ["a path carrying a fragment", "/customers#loop"],
  ])(
    "refuses %s as a return path and falls back to Home",
    async (_label, hostile) => {
      const user = userEvent.setup();
      const client = createFixturePortalClient();
      await client.signIn();

      const harness = renderPortal({
        path: `/offline?return=${encodeURIComponent(hostile)}`,
        client,
      });

      await user.click(await screen.findByRole("button", { name: /^retry$/i }));

      await waitFor(() => {
        expect(harness.history.at(-1)).toBe("/home");
      });
    },
  );

  it("returns to a valid internal path with its query string intact", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();
    const harness = renderPortal({
      path: `/offline?return=${encodeURIComponent("/customers/victor-dubois?commercial=lapsed")}`,
      client,
    });

    await user.click(await screen.findByRole("button", { name: /^retry$/i }));

    await waitFor(() => {
      expect(harness.history.at(-1)).toBe(
        "/customers/victor-dubois?commercial=lapsed",
      );
    });
  });

  it.each([
    ["an external URL", "https://evil.example/steal"],
    ["a protocol-relative host", "//evil.example"],
    ["a recursive offline path", "/offline?again=1"],
    ["a carriage return", "\r/home"],
  ])(
    "sanitises %s passed as the returnTo prop rather than trusting the caller",
    async (_label, hostile) => {
      const user = userEvent.setup();
      const client = createFixturePortalClient();
      await client.signIn();

      // The prop is a code path rather than a URL, which makes it easy to
      // assume it is already safe. It is not, so OfflinePage has to validate
      // it too: this mounts the page directly to prove the prop cannot bypass
      // the check.
      const memory = memoryLocation({ path: "/offline", record: true });
      const queryClient = createQueryClient();

      render(
        <PortalClientProvider client={client}>
          <QueryClientProvider client={queryClient}>
            <Router hook={memory.hook} searchHook={memory.searchHook}>
              <OfflinePage returnTo={hostile} />
            </Router>
          </QueryClientProvider>
        </PortalClientProvider>,
      );

      await user.click(await screen.findByRole("button", { name: /^retry$/i }));

      await waitFor(() => {
        expect(memory.history.at(-1)).toBe("/home");
      });
    },
  );

  it("honours a valid returnTo prop", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();

    const memory = memoryLocation({ path: "/offline", record: true });
    const queryClient = createQueryClient();

    render(
      <PortalClientProvider client={client}>
        <QueryClientProvider client={queryClient}>
          <Router hook={memory.hook} searchHook={memory.searchHook}>
            <OfflinePage returnTo="/customers?commercial=lapsed" />
          </Router>
        </QueryClientProvider>
      </PortalClientProvider>,
    );

    await user.click(await screen.findByRole("button", { name: /^retry$/i }));

    await waitFor(() => {
      expect(memory.history.at(-1)).toBe("/customers?commercial=lapsed");
    });
  });

  it("hides cached customer data when one page read fails offline", async () => {
    // The session still succeeds here on purpose: a page-specific offline
    // failure has to work on its own, without the gate noticing first.
    const base = createFixturePortalClient();
    await base.signIn();

    let offline = false;
    const flaky: PortalClient = {
      ...base,
      getToday: async () => {
        if (offline) {
          throw new PortalOfflineError();
        }
        return base.getToday();
      },
    };

    const harness = renderPortal({ path: "/home", client: flaky });
    await screen.findByRole("heading", { level: 1, name: /since yesterday/i });
    expect(screen.getByText(/maya@singh\.example\.org/i)).toBeInTheDocument();

    offline = true;
    await harness.queryClient.invalidateQueries({ queryKey: portalKeys.today });

    await waitFor(() => {
      expect(harness.history.at(-1)).toContain("/offline");
    });
    expect(screen.queryByText(/maya@singh\.example\.org/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: /since yesterday/i })).not.toBeInTheDocument();
    expect((await base.getSession()).signedIn).toBe(true);
  });

  it("shows a not-found page for an unknown route", async () => {
    const client = createFixturePortalClient();
    await client.signIn();
    renderPortal({ path: "/reports/quarterly", client });

    expect(
      await screen.findByRole("heading", { name: /page not found/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("/reports/quarterly")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /go to home/i }),
    ).toHaveAttribute("href", "/home");
  });
});

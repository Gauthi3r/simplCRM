import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { FIXTURE_CONNECTION_REQUEST_ID } from "@/fixtures/data";
import { externalNavigation } from "@/lib/external-redirect";
import { renderPortal } from "@/test/render";
import type { PortalClient } from "@/lib/types";

const CONNECT_PATH = `/connect?request=${FIXTURE_CONNECTION_REQUEST_ID}`;

let assign: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  assign = vi.spyOn(externalNavigation, "assign").mockImplementation(() => {});
});

afterEach(() => {
  assign.mockRestore();
});

async function renderConnect(options: { path?: string; client?: PortalClient; signedIn?: boolean } = {}) {
  const client = options.client ?? createFixturePortalClient();
  if (options.signedIn !== false) {
    await client.signIn();
  }
  return renderPortal({ path: options.path ?? CONNECT_PATH, client });
}

describe("Connect an agent", () => {
  it("shows who is asking, where the answer goes, and what access means", async () => {
    await renderConnect();

    const request = await screen.findByRole("region", { name: /connection request/i });
    expect(
      within(request).getByRole("heading", { name: "Claude wants to connect to your CRM" }),
    ).toBeInTheDocument();
    expect(request).toHaveTextContent("Returns toClaude (claude.ai)");
    expect(request).toHaveTextContent(/what the app calls itself/);
    expect(within(request).getByText(/every customer record/)).toBeInTheDocument();
    expect(within(request).getByText("Approve other connections")).toBeInTheDocument();
    expect(within(request).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("approves and returns to Claude with the code and state", async () => {
    const user = userEvent.setup();
    await renderConnect();

    await user.click(await screen.findByRole("button", { name: "Approve" }));

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    const destination = new URL(String(assign.mock.calls[0][0]));
    expect(`${destination.origin}${destination.pathname}`).toBe(
      "https://claude.ai/api/mcp/auth_callback",
    );
    expect(destination.searchParams.get("code")).toBe("demo-code");
    expect(destination.searchParams.get("state")).toBe("demo-state");
    expect(await screen.findByText("Returning to claude.ai…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
  });

  it("denies and returns to Claude with access_denied", async () => {
    const user = userEvent.setup();
    await renderConnect();

    await user.click(await screen.findByRole("button", { name: "Deny" }));

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    const destination = new URL(String(assign.mock.calls[0][0]));
    expect(destination.searchParams.get("error")).toBe("access_denied");
    expect(destination.searchParams.has("code")).toBe(false);
  });

  it("treats an answered request as expired", async () => {
    const client = createFixturePortalClient();
    await client.signIn();
    await client.approveConnection(FIXTURE_CONNECTION_REQUEST_ID);
    await renderConnect({ client, signedIn: false });

    expect(await screen.findByText("This request has expired")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it.each(["/connect", "/connect?request=short", `/connect?request=${"x".repeat(44)}`])(
    "explains how an agent connects at %s without asking the server",
    async (path) => {
      const client = createFixturePortalClient();
      const spy = vi.spyOn(client, "getConnectionRequest");
      await renderConnect({ path, client });

      expect(
        await screen.findByRole("heading", { level: 1, name: /no agent is asking to connect/i }),
      ).toBeInTheDocument();
      const howTo = screen.getByRole("region", { name: /how to connect an agent/i });
      expect(howTo).toHaveTextContent(/approve or deny/i);
      expect(within(howTo).getByRole("link", { name: /go to home/i })).toHaveAttribute(
        "href",
        "/home",
      );
      // No list of connections, and nothing to approve.
      expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it("asks a signed-out visitor to sign in first, and keeps the request", async () => {
    const user = userEvent.setup();
    const view = await renderConnect({ signedIn: false });

    await user.click(await screen.findByRole("button", { name: /continue with google/i }));

    expect(
      await screen.findByRole("heading", { name: "Claude wants to connect to your CRM" }),
    ).toBeInTheDocument();
    expect(view.history.at(-1)).toBe(CONNECT_PATH);
  });

  it("stays put when the server hands back an address it should not have", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    const client: PortalClient = {
      ...base,
      approveConnection: async () => ({ redirectUrl: "javascript:alert(1)" }),
    };
    await renderConnect({ client });

    await user.click(await screen.findByRole("button", { name: "Approve" }));

    expect(await screen.findByText(/stayed here/)).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it("hands the code to an app scheme the CRM's configuration allows, with no list in the browser", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    const client: PortalClient = {
      ...base,
      getConnectionRequest: async (requestId) => ({
        requestId,
        clientName: "Cursor",
        returnsTo: "cursor://anysphere.cursor-mcp",
        returnsToKind: "configured",
        expiresAt: "2026-08-23T09:10:00.000Z",
      }),
      approveConnection: async () => ({
        redirectUrl: "cursor://anysphere.cursor-mcp/oauth/callback?code=c&state=s",
      }),
    };
    await renderConnect({ client });

    const request = await screen.findByRole("region", { name: /connection request/i });
    expect(request).toHaveTextContent(
      "Returns toAn app your CRM's configuration allows (cursor://anysphere.cursor-mcp)",
    );
    expect(within(request).getByRole("alert")).toHaveTextContent(/added in your CRM's configuration/);

    await user.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("cursor://anysphere.cursor-mcp/oauth/callback?code=c&state=s"),
    );
  });

  it("stays put when the address leaves the origin the operator was shown", async () => {
    const user = userEvent.setup();
    const base = createFixturePortalClient();
    const client: PortalClient = {
      ...base,
      approveConnection: async () => ({ redirectUrl: "https://evil.example/api/mcp/auth_callback?code=c" }),
    };
    await renderConnect({ client });

    await user.click(await screen.findByRole("button", { name: "Approve" }));

    expect(await screen.findByText(/stayed here/)).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it("flags a request whose return address cannot be read", async () => {
    const base = createFixturePortalClient();
    const client: PortalClient = {
      ...base,
      getConnectionRequest: async (requestId) => ({
        requestId,
        clientName: "Claude",
        returnsTo: "not an address",
        returnsToKind: "configured",
        expiresAt: "2026-08-23T09:10:00.000Z",
      }),
    };
    await renderConnect({ client });

    expect(await screen.findByRole("alert")).toHaveTextContent(/does not normally send approvals/);
  });

  it("offers Back, falling back to Home", async () => {
    const user = userEvent.setup();
    const view = await renderConnect({ path: "/connect" });

    const back = await screen.findByRole("link", { name: /^back$/i });
    expect(back).toHaveAttribute("href", "/home");

    const historyBack = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const length = vi.spyOn(window.history, "length", "get").mockReturnValue(1);
    await user.click(back);

    await waitFor(() => expect(view.history.at(-1)).toBe("/home"));
    expect(historyBack).not.toHaveBeenCalled();
    historyBack.mockRestore();
    length.mockRestore();
  });

  it("keeps Back on a live request too", async () => {
    await renderConnect();

    await screen.findByRole("region", { name: /connection request/i });
    expect(screen.getByRole("link", { name: /^back$/i })).toHaveAttribute("href", "/home");
  });
});

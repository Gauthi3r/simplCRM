import { screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { renderPortal } from "@/test/render";

async function signedInClient() {
  const client = createFixturePortalClient();
  await client.signIn();
  return client;
}

describe("demo notice", () => {
  it("is absent without fixture controls, as in production", async () => {
    renderPortal({ path: "/home", client: await signedInClient(), fixtureMode: false });

    await screen.findByRole("heading", { level: 1, name: /since yesterday/i });
    expect(screen.queryByRole("note", { name: "About this demo" })).not.toBeInTheDocument();
  });

  it("says the data is invented, links the code and stays dismissed across screens", async () => {
    const user = userEvent.setup();
    const harness = renderPortal({ path: "/home", client: await signedInClient() });

    const notice = await screen.findByRole("note", { name: "About this demo" });
    expect(notice).toHaveTextContent(/sample data/i);
    expect(within(notice).getByRole("link", { name: "GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/Gauthi3r/simplCRM",
    );

    await user.click(within(notice).getByRole("button", { name: "Dismiss demo notice" }));
    expect(screen.queryByRole("note", { name: "About this demo" })).not.toBeInTheDocument();

    harness.navigate("/growth");
    await screen.findByRole("heading", { level: 1, name: /paying customers/i });
    expect(screen.queryByRole("note", { name: "About this demo" })).not.toBeInTheDocument();
  });
});

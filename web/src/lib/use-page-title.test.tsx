import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createFixturePortalClient } from "@/fixtures/client";
import { pageTitle, usePageTitle } from "@/lib/use-page-title";
import { renderPortal } from "@/test/render";

describe("usePageTitle", () => {
  it("names the screen before the product", () => {
    expect(pageTitle("Growth")).toBe("Growth · SimplCRM");
    expect(pageTitle(null)).toBe("SimplCRM");
  });

  it("follows the screen it is given", () => {
    const { rerender } = renderHook(({ title }) => usePageTitle(title), {
      initialProps: { title: "Home" as string | null },
    });
    expect(document.title).toBe("Home · SimplCRM");

    rerender({ title: "Customers" });
    expect(document.title).toBe("Customers · SimplCRM");
  });
});

describe("page titles", () => {
  it("names each screen in the browser tab", async () => {
    const client = createFixturePortalClient();
    await client.signIn();
    const harness = renderPortal({ path: "/home", client });
    await waitFor(() => expect(document.title).toBe("Home · SimplCRM"));

    harness.navigate("/customers");
    await waitFor(() => expect(document.title).toBe("Customers · SimplCRM"));

    harness.navigate("/customers/nadia-haddad");
    await waitFor(() => expect(document.title).toBe("Nadia Haddad · SimplCRM"));

    harness.navigate("/growth");
    await waitFor(() => expect(document.title).toBe("Growth · SimplCRM"));
  });
});

/**
 * The capitalisation rule (web/AGENTS.md, "Copy"), pinned on what
 * every screen actually renders: card and section titles (h2, h3), buttons,
 * tabs, filter options, menu items, nav items and pills are Title Case.
 * Sentences (the h1 headline, empty and error messages, tooltips, toasts,
 * captions) are not collected here.
 *
 * Each screen renders in the fixture build, signed in, at phone and desktop
 * widths, and every collected label must pass `titleCaseProblems`.
 * Customer-authored text (names, notes, follow-ups) is data, not a title,
 * so the rows that carry it are not collected.
 */

import { screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { NAV_ITEMS } from "@/components/shell/floating-nav";
import { createFixturePortalClient } from "@/fixtures/client";
import { isTitleCase, titleCaseProblems } from "@/lib/title-case";
import { renderPortal } from "@/test/render";

describe("titleCaseProblems", () => {
  it("accepts Title Case with small words lower case unless first", () => {
    for (const text of [
      "Needs You",
      "Running by Itself",
      "Where Sign-ups Come From",
      "New Sign-ups",
      "Trials Ending",
      "Open Customer",
      "From Sign-up to Paying",
      "Set by Your Agent",
      "On iPhone",
      "A Note for the Team",
      "7 Days",
      "Signing Out…",
    ]) {
      expect(titleCaseProblems(text), text).toEqual([]);
    }
  });

  it("names each word that breaks it", () => {
    expect(titleCaseProblems("Trials ending")).toEqual(["ending"]);
    expect(titleCaseProblems("Running By Itself")).toEqual(["By"]);
    expect(titleCaseProblems("add note")).toEqual(["add", "note"]);
    expect(titleCaseProblems("Where sign-ups come from")).toEqual(["sign-ups", "come", "from"]);
    // A small word is capitalised when it is the last.
    expect(titleCaseProblems("Where Sign-ups Come from")).toEqual(["from"]);
  });
});

describe("the nav", () => {
  it("names every destination in Title Case", () => {
    for (const item of NAV_ITEMS) {
      expect(isTitleCase(item.label), item.label).toBe(true);
    }
  });
});

/** Visible text of an element, with visually hidden parts left out. */
function visibleText(element: Element): string {
  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll(".sr-only, [aria-hidden='true'], svg").forEach((node) => node.remove());
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Elements whose text is customer data or a sentence, never a title. */
const SKIP = [
  // A row that is one link carries a name and a sentence of detail.
  "a[href^='/customers/']",
  "[data-sentence]",
];

function collectLabels(): Array<{ kind: string; text: string }> {
  const out: Array<{ kind: string; text: string }> = [];
  const add = (kind: string, elements: Iterable<Element>) => {
    for (const element of elements) {
      if (SKIP.some((selector) => element.closest(selector))) continue;
      const text = visibleText(element);
      if (text === "" || !/\p{L}/u.test(text)) continue;
      out.push({ kind, text });
    }
  };
  add("heading", document.querySelectorAll("h2, h3"));
  add("button", document.querySelectorAll("button, [role='button']"));
  add("tab", document.querySelectorAll("[role='tab']"));
  add("option", document.querySelectorAll("[role='radio'], [role='menuitem'], [role='menuitemradio']"));
  add("pill", document.querySelectorAll("[data-pill]"));
  add("dialog title", document.querySelectorAll("[role='dialog'] [slot='title'], [role='alertdialog'] [slot='title']"));
  return out;
}

const SCREENS: Array<{ path: string; ready: RegExp }> = [
  { path: "/home", ready: /since yesterday/i },
  { path: "/growth", ready: /paying customer/i },
  { path: "/customers", ready: /customers/i },
  { path: "/customers/marit-solberg", ready: /./ },
  { path: "/customers/maya-singh", ready: /./ },
  { path: "/settings", ready: /./ },
  { path: "/connect", ready: /./ },
];

describe("every screen's titles, buttons, tabs, options and pills", () => {
  for (const width of [390, 1440]) {
    for (const { path, ready } of SCREENS) {
      it(`are Title Case on ${path} at ${width}px`, async () => {
        const client = createFixturePortalClient();
        await client.signIn();
        renderPortal({ path, client, width });

        await screen.findAllByRole("heading", { level: 1, name: ready });
        // Every read settles: no loading placeholder left.
        await waitFor(() => expect(document.querySelector("[aria-busy='true']")).toBeNull(), { timeout: 4000 });

        const bad = collectLabels().filter(({ text }) => !isTitleCase(text));
        expect(bad).toEqual([]);
      });
    }
  }

  it("are Title Case in the avatar menu and the fixture Demo menu", async () => {
    const user = userEvent.setup();
    const client = createFixturePortalClient();
    await client.signIn();
    renderPortal({ path: "/home", client, width: 1440 });
    await screen.findByRole("heading", { level: 1, name: /since yesterday/i });

    await user.click(screen.getByRole("button", { name: /account menu|open menu/i }));
    const items = await screen.findAllByRole("menuitem");
    for (const item of items) {
      expect(isTitleCase(visibleText(item)), visibleText(item)).toBe(true);
    }
  });

  it("are Title Case on the sign-in screen", async () => {
    renderPortal({ path: "/home" });
    await screen.findByRole("button", { name: /continue with google/i });
    expect(collectLabels().filter(({ text }) => !isTitleCase(text))).toEqual([]);
  });
});

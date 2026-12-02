/**
 * Layout rules that live in a stylesheet, where no component test can see
 * them.
 *
 * The scrollbar gutter: a short page does not scroll and a long one does, and
 * with a classic scrollbar the wordmark row would move sideways between them.
 * Reserving the gutter on `html` keeps the content width, and so the row, the
 * same on every route.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// Vitest runs from web/ (every npm script does).
const indexCss = readFileSync(join(process.cwd(), "src", "index.css"), "utf8");

describe("the page frame", () => {
  it("keeps the scrollbar's room on every page, scrolling or not", () => {
    expect(indexCss).toMatch(/html\s*\{[^}]*scrollbar-gutter:\s*stable/);
  });
});

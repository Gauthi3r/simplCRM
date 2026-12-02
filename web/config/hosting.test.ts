/**
 * Crawler exclusion, asserted against the real files.
 *
 * A CRM holds customer records, so it never wants to be indexed. The hosting
 * headers (`X-Robots-Tag`, CSP and friends) and the rewrites live in the
 * repo's `firebase.json` and are tested by `functions/src/hosting.test.ts`;
 * this file covers the two pieces the web app ships itself: the robots meta
 * tag in the HTML shell and `robots.txt`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
}

const robotsTxt = read("../public/robots.txt");
const indexHtml = read("../index.html");

describe("search policy", () => {
  it("asks crawlers not to index or archive the HTML shell", () => {
    expect(indexHtml).toContain(`name="robots"`);
    expect(indexHtml).toContain("noindex,nofollow,noarchive");
  });

  it("disallows everything in robots.txt", () => {
    const lines = robotsTxt
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"));

    expect(lines).toContain("User-agent: *");
    expect(lines).toContain("Disallow: /");
  });
});

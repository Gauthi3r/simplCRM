/**
 * Brand rules, asserted against the source so a later edit cannot drift past
 * them: ink, white and one green, the same as the marketing site.
 *
 * Here rather than beside the shell's tests because it reads files, and only
 * this project carries Node's types.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// Vitest runs from web/ (every npm script does).
const SRC = join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

/** Code with comments removed: comments may say anything, copy may not. */
function codeOf(path: string): string {
  return readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("Brand rules", () => {
  it("has one green, defined once as the accent", () => {
    const definitions = sourceFiles(SRC)
      .filter((path) => /#0e7a4d/i.test(readFileSync(path, "utf8")))
      .map((path) => path.slice(SRC.length + 1));

    expect(definitions).toEqual(["styles/brand.css"]);
  });

  it("matches the site's mark and wordmark", () => {
    const wordmark = readFileSync(join(SRC, "components/shell/wordmark.tsx"), "utf8");
    const favicon = readFileSync(join(process.cwd(), "public/favicon.svg"), "utf8");

    expect(wordmark).toContain(">simpl</span>crm");
    expect(wordmark).toContain('viewBox="0 0 28 28"');
    expect(favicon.toLowerCase()).toContain("#0e7a4d");
  });

  it("has no em dash or en dash in a string anywhere in the app", () => {
    const files = sourceFiles(SRC).filter((path) => !path.includes("/components/base/"));
    expect(files.length).toBeGreaterThan(40);
    for (const path of files) {
      // The lone dash placeholder for an empty value is the one exception.
      const code = codeOf(path).replace(/EM_DASH = "—"/, "");
      expect({ path, dash: /[–—]/.test(code) }).toEqual({ path, dash: false });
    }
  });
});

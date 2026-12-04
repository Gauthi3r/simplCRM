/**
 * The repository's `firebase.json`, asserted against the configuration.
 *
 * It lives here rather than in the web app because two of its promises are
 * about these functions: Hosting must send the MCP and OAuth paths to
 * `crmMcp` in the region `config.region` deploys it to, and a deploy into an
 * existing Firebase project must touch only the `simplcrm` codebase and the
 * `crm` Hosting target. The third promise is that nothing in the file names
 * a project, so it works unchanged in any project that adopts it.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

import { config } from "./config";

type Rewrite = { source: string; destination?: string; function?: { functionId: string; region?: string } };
type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };
type HostingTarget = { target?: string; site?: string; public: string; rewrites: Rewrite[]; headers: HeaderRule[] };
type FirebaseJson = {
  functions: Array<{ source: string; codebase: string; ignore?: string[] }>;
  hosting: HostingTarget[];
};

/** `npm test` runs from `functions/`; the file sits one level up. */
function firebaseJsonPath(): string {
  const candidates = [resolve(process.cwd(), "../firebase.json"), resolve(process.cwd(), "firebase.json")];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error(`Could not find firebase.json. Looked in: ${candidates.join(", ")}`);
  }
  return found;
}

const raw = readFileSync(firebaseJsonPath(), "utf8");
const firebaseJson = JSON.parse(raw) as FirebaseJson;

function crmHosting(): HostingTarget {
  const hosting = firebaseJson.hosting.find((entry) => entry.target === "crm");
  assert.ok(hosting, "firebase.json has no hosting entry with target \"crm\"");
  return hosting;
}

function header(key: string): string {
  const everywhere = crmHosting().headers.find((rule) => rule.source === "**");
  const value = everywhere?.headers.find((entry) => entry.key === key)?.value;
  assert.ok(value, `no ${key} header on "**"`);
  return value;
}

/** The CSP as `directive -> sources`. */
function contentSecurityPolicy(): Map<string, string[]> {
  return new Map(
    header("Content-Security-Policy")
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .filter((parts) => parts[0] !== "")
      .map(([name, ...sources]) => [name ?? "", sources]),
  );
}

describe("firebase.json", () => {
  it("deploys the functions as their own codebase", () => {
    assert.deepEqual(
      firebaseJson.functions.map(({ source, codebase }) => ({ source, codebase })),
      [{ source: "functions", codebase: "simplcrm" }],
    );
  });

  it("serves the web app from a named Hosting target, not a hard-coded site", () => {
    const hosting = crmHosting();
    assert.equal(hosting.site, undefined);
    assert.equal(hosting.public, "web/dist");
  });

  it("sends /mcp, /oauth/** and /.well-known/** to crmMcp in the configured region", () => {
    const rewrites = crmHosting().rewrites;
    for (const source of ["/mcp", "/oauth/**", "/.well-known/**"]) {
      const rewrite = rewrites.find((entry) => entry.source === source);
      assert.ok(rewrite, `no rewrite for ${source}`);
      assert.equal(rewrite.function?.functionId, "crmMcp", source);
      // Omitted means us-central1. Either way it has to be where the
      // function is deployed, or every MCP request 404s.
      assert.equal(rewrite.function?.region ?? "us-central1", config.region, `${source}: region`);
    }
  });

  it("falls back to the app shell only after every function rewrite", () => {
    const rewrites = crmHosting().rewrites;
    const last = rewrites.at(-1);
    assert.deepEqual(last, { source: "**", destination: "/index.html" });
    assert.equal(rewrites.filter((entry) => entry.source === "**").length, 1);
  });

  it("names no Firebase project anywhere", () => {
    const hostnames = raw.match(/[a-z0-9*][a-z0-9.*-]*\.(?:firebaseapp\.com|web\.app|cloudfunctions\.net|run\.app)/gi) ?? [];
    assert.ok(hostnames.length > 0, "expected the CSP to allow the Firebase hosts");
    for (const hostname of hostnames) {
      assert.match(hostname, /^\*\./, `${hostname} names a project; use a wildcard`);
    }
    assert.doesNotMatch(raw, /"(?:projectId|project|site)"\s*:/);
  });

  it("locks the page down with a CSP that still lets Firebase sign-in and the callable through", () => {
    const csp = contentSecurityPolicy();
    assert.deepEqual(csp.get("default-src"), ["'self'"]);
    assert.deepEqual(csp.get("object-src"), ["'none'"]);
    assert.deepEqual(csp.get("frame-ancestors"), ["'none'"]);
    assert.deepEqual(csp.get("base-uri"), ["'self'"]);

    const connect = csp.get("connect-src") ?? [];
    for (const source of [
      "'self'",
      "https://identitytoolkit.googleapis.com",
      "https://securetoken.googleapis.com",
      "https://*.cloudfunctions.net",
    ]) {
      assert.ok(connect.includes(source), `connect-src lacks ${source}`);
    }
    const frames = csp.get("frame-src") ?? [];
    assert.ok(frames.includes("https://*.firebaseapp.com"), "frame-src lacks the Auth popup's host");
  });

  it("keeps the app out of search engines and out of frames", () => {
    assert.equal(header("X-Robots-Tag"), "noindex, nofollow, noarchive");
    assert.equal(header("X-Frame-Options"), "DENY");
    assert.equal(header("Cache-Control"), "no-store");
  });
});

describe("what a deploy uploads", () => {
  /** Test-only modules: compiled into `lib/` by the build, never deployed. */
  const TEST_ONLY = ["mcp-fixtures", "mcp-memory-store"];

  it("leaves compiled tests and test-only modules out of the functions upload", () => {
    const ignore = firebaseJson.functions.find((entry) => entry.codebase === "simplcrm")?.ignore ?? [];
    assert.ok(ignore.includes("lib/**/*.test.js"));
    for (const name of TEST_ONLY) {
      assert.ok(ignore.includes(`lib/crm/${name}.js`), name);
    }
  });

  it("imports the test-only modules from tests alone, so leaving them out breaks nothing", () => {
    // `npm test` runs from `functions/`, like `firebaseJsonPath` above.
    const sources = [resolve(process.cwd(), "src"), resolve(process.cwd(), "functions/src")].find((candidate) =>
      existsSync(resolve(candidate, "index.ts")),
    );
    assert.ok(sources, "Could not find functions/src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(path);
        } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
          files.push(path);
        }
      }
    };
    walk(sources);
    for (const file of files) {
      if (TEST_ONLY.some((name) => file.endsWith(`${name}.ts`))) {
        continue;
      }
      const text = readFileSync(file, "utf8");
      for (const name of TEST_ONLY) {
        assert.doesNotMatch(text, new RegExp(`from "\\./${name}"`), `${file} imports ${name}`);
      }
      // The end-to-end suite and its harness (`src/e2e/`) are left out whole.
      if (!file.includes(`${join("src", "e2e")}`)) {
        assert.doesNotMatch(text, /from "\.{1,2}\/e2e\//, `${file} imports the end-to-end suite`);
      }
    }
  });

  it("leaves the end-to-end suite out of the functions upload", () => {
    const ignore = firebaseJson.functions.find((entry) => entry.codebase === "simplcrm")?.ignore ?? [];
    assert.ok(ignore.includes("lib/e2e/**"));
  });
});

// Checks on the built page (run after `npm run build`): honest copy, no leaks, no third-party requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const html = readFileSync("dist/index.html", "utf8");
const text = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ");
const config = readFileSync("src/config.ts", "utf8");
const files = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });

test("no em dash or en dash in the page", () => {
  assert.ok(!/[–—]/.test(text), "found an em or en dash in the visible text");
});

test("every address on the page is on an example domain", () => {
  const emails = html.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
  for (const e of emails) assert.match(e, /@example\.(com|org|net)$/, e);
});

test("every outbound link comes from src/config.ts", () => {
  const hrefs = [...html.matchAll(/href="(https?:[^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith("https://simplcrm.app"));
  assert.ok(hrefs.length > 0);
  for (const u of hrefs) assert.ok(config.includes(`"${u}"`), `${u} is not in src/config.ts`);
});

test("only the product's real tool names appear", () => {
  const real = new Set(["crm_status", "crm_today", "crm_count_customers", "crm_list_customers", "crm_get_customer", "crm_add_note", "crm_add_follow_up", "crm_complete_follow_up"]);
  for (const t of new Set(text.match(/crm_[a-z_]+/g) ?? [])) assert.ok(real.has(t), `${t} is not a real tool`);
});

test("the page presents a released, open source product", () => {
  assert.equal(text.match(/pre-release|not released|coming soon|waitlist|open source is next/i), null);
  assert.match(text, /Open source/);
  assert.match(html, /Get it on GitHub/);
});

test("search engines get one consistent address and a description that fits", () => {
  const origin = config.match(/origin: "([^"]+)"/)[1];
  assert.match(html, new RegExp(`<link rel="canonical" href="${origin}/">`));
  assert.match(html, new RegExp(`<meta property="og:url" content="${origin}/">`));
  assert.ok(readFileSync("dist/robots.txt", "utf8").includes(`Sitemap: ${origin}/sitemap.xml`));
  assert.ok(readFileSync("dist/sitemap.xml", "utf8").includes(`<loc>${origin}/</loc>`));
  const description = html.match(/<meta name="description" content="([^"]+)">/)[1];
  assert.ok(description.length >= 70 && description.length <= 160, `description is ${description.length} characters`);
  assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1);
  const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(data["@graph"].map((x) => x["@type"]), ["WebSite", "SoftwareApplication"]);
  assert.match(readFileSync("dist/404.html", "utf8"), /<meta name="robots" content="noindex">/);
});

test("nothing in the build loads from another origin", () => {
  for (const f of files("dist").filter((f) => /\.(html|css|js)$/.test(f))) {
    const src = readFileSync(f, "utf8");
    const remote = [...src.matchAll(/(?:src=|url\(|@import\s+|from\s+|import\()\s*["']?(https?:\/\/[^"')\s]+)/g)].map((m) => m[1]);
    assert.deepEqual(remote, [], `${f} loads ${remote.join(", ")}`);
  }
});

test("no key or secret in the sources or the build", () => {
  const key = /(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY/;
  for (const f of [...files("src"), ...files("dist"), ...files("brand"), "README.md"].filter((f) => /\.(astro|ts|css|html|md|json|svg|js)$/.test(f))) {
    const m = readFileSync(f, "utf8").match(key);
    assert.equal(m, null, `${f} contains something shaped like a key`);
  }
});

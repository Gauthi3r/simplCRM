#!/usr/bin/env node
/**
 * Screenshots of the demo build, for the README and for design review.
 *
 *   npm run build:fixture
 *   npm run screenshots                     # the README set, into ../docs/images
 *   npm run screenshots -- --review <dir>   # every screen at 390px and 1440px, full page
 *
 * Serves `dist/` on 127.0.0.1 at a free port, drives headless Chrome over the
 * DevTools protocol at device scale factor 2 and writes WebP files. No
 * dependencies beyond Node 22 (`http`, `fs`, the global `WebSocket`) and an
 * installed Chrome or Chromium; set `CHROME_PATH` when it is not in a usual
 * place. Run it against a fixture build only: it photographs whatever `dist/`
 * holds.
 */

/* oxlint-disable no-await-in-loop, no-console -- a command-line script: one page at a time, and it reports each file it writes. */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const DIST = join(WEB, "dist");
/** `FIXTURE_CONNECTION_REQUEST_ID` in `src/fixtures/data.ts`. */
const CONNECTION_REQUEST = "demoConnectionRequest".padEnd(43, "0");

const README_SHOTS = [
  { name: "home", path: "/home" },
  { name: "customers", path: "/customers/nadia-haddad" },
  { name: "growth", path: "/growth" },
  { name: "connect", path: `/connect?request=${CONNECTION_REQUEST}` },
];
const REVIEW_SHOTS = [
  ...README_SHOTS,
  { name: "customers-list", path: "/customers" },
  { name: "settings", path: "/settings" },
  { name: "not-found", path: "/nowhere" },
];

const reviewIndex = process.argv.indexOf("--review");
const review = reviewIndex !== -1;
const outDir = resolve(review ? process.argv[reviewIndex + 1] ?? "screenshots" : join(WEB, "../docs/images"));
const shots = review
  ? REVIEW_SHOTS.flatMap(({ name, path }) => [
      { name: `${name}-390`, path, width: 390, height: 844, fullPage: true },
      { name: `${name}-1440`, path, width: 1440, height: 900, fullPage: true },
    ])
  : README_SHOTS.map(({ name, path }) => ({ name, path, width: 1280, height: 860, fullPage: false }));

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain" };

function serveDist() {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    let file = resolve(DIST, `.${path}`);
    // Anything that is not a file inside dist/ gets the app shell, as on the host.
    if (!file.startsWith(DIST + sep) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html");
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(file));
  });
  return new Promise((ready) => server.listen(0, "127.0.0.1", () => ready(server)));
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) throw new Error("Chrome not found. Set CHROME_PATH.");
  return found;
}

/** Launches headless Chrome and resolves with a DevTools session on a blank page. */
async function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), "simplcrm-shots-"));
  const chrome = spawn(findChrome(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const endpoint = await new Promise((found, fail) => {
    let log = "";
    chrome.stderr.on("data", (chunk) => {
      log += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(log);
      if (match) found(match[1]);
    });
    chrome.on("exit", () => fail(new Error("Chrome exited before it was ready.")));
  });

  const socket = new WebSocket(endpoint);
  await new Promise((open) => socket.addEventListener("open", open, { once: true }));
  let nextId = 0;
  const pending = new Map();
  const listeners = new Set();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id !== undefined) {
      const { done, fail } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) fail(new Error(message.error.message));
      else done(message.result);
    } else for (const listener of listeners) listener(message);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((done, fail) => {
      const id = ++nextId;
      pending.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const nextEvent = (method) =>
    new Promise((seen) => {
      const listener = (message) => {
        if (message.method === method) {
          listeners.delete(listener);
          seen(message.params);
        }
      };
      listeners.add(listener);
    });

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  await page("Page.enable");
  await page("Runtime.enable");

  return {
    page,
    nextEvent,
    async close() {
      socket.close();
      const exited = new Promise((done) => chrome.once("exit", done));
      chrome.kill();
      await exited;
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function evaluate(page, expression) {
  const { result } = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return result.value;
}

/** Waits until the screen has its heading, its fonts and no loading skeleton. */
async function settle(page) {
  for (let tries = 0; tries < 100; tries++) {
    const ready = await evaluate(page, `document.fonts.status === "loaded" && !!document.querySelector("h1") && !document.querySelector('[aria-busy="true"]')`);
    if (ready) break;
    await sleep(100);
  }
  // Charts and the nav pill animate in; let them finish.
  await sleep(1200);
}

const server = await serveDist();
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChrome();
mkdirSync(outDir, { recursive: true });

try {
  for (const shot of shots) {
    await browser.page("Emulation.setDeviceMetricsOverride", { width: shot.width, height: shot.height, deviceScaleFactor: 2, mobile: shot.width < 768 });
    const loaded = browser.nextEvent("Page.loadEventFired");
    await browser.page("Page.navigate", { url: origin + shot.path });
    await loaded;
    await settle(browser.page);
    // The demo notice is for visitors; the README shows the app itself.
    if (!review) {
      await evaluate(browser.page, `document.querySelector("[data-demo-notice] button")?.click()`);
      await sleep(200);
    }

    let clip;
    if (shot.fullPage) {
      const height = await evaluate(browser.page, "document.documentElement.scrollHeight");
      clip = { x: 0, y: 0, width: shot.width, height, scale: 1 };
    }
    const { data } = await browser.page("Page.captureScreenshot", { format: "webp", quality: 82, captureBeyondViewport: !!clip, clip });
    const file = join(outDir, `${shot.name}.webp`);
    writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`${file}  ${Math.round(Buffer.byteLength(data, "base64") / 1024)} kB`);
  }
} finally {
  await browser.close();
  server.close();
}

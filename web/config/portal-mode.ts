/**
 * Build-mode guard and public Firebase configuration for the SimplCRM web app.
 *
 * Two modes, and no third. `fixture` serves the in-memory demo catalogue;
 * `production` talks to Firebase Authentication and the `crmPortalApi`
 * callable. Anything else (an empty mode, Vite's default `development`, a
 * typo) stops the build rather than picking one, because the two failure modes
 * are a shippable-looking bundle full of invented customers and a dev server
 * quietly pointed at real customer data.
 *
 * `readFirebaseConfig` lives beside it because it answers the same question at
 * the same moment: is this build actually configured? It is imported by
 * `vite.config.ts`, so a `production` build with a missing, blank or
 * placeholder value fails before a bundle exists, and by `src/lib/firebase.ts`,
 * so a bundle that somehow shipped unconfigured says so instead of failing
 * later inside the SDK.
 *
 * Every value read here is **public** web configuration. It identifies a
 * Firebase project and the region its functions run in; it authorizes nothing.
 * That is why these are `VITE_*` at all, and why this module reads exactly
 * these names and no others: a secret must never be reachable from here.
 */

export type PortalMode = "fixture" | "production";

const MODES: readonly PortalMode[] = ["fixture", "production"];

export function assertSupportedPortalMode(mode: string): PortalMode {
  for (const supported of MODES) {
    if (supported === mode) {
      return supported;
    }
  }

  throw new Error(
    `Unsupported portal mode "${mode}". Use fixture (npm run dev, npm run build:fixture) or production (npm run build).`,
  );
}

export type FirebaseBrowserConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  /** Where `crmPortalApi` is deployed. Must match `region` in the functions config. */
  functionsRegion: string;
};

/** Firebase's own default, and the default in the functions config. */
export const DEFAULT_FUNCTIONS_REGION = "us-central1";

const API_KEY = "VITE_FIREBASE_API_KEY";
const AUTH_DOMAIN = "VITE_FIREBASE_AUTH_DOMAIN";
const PROJECT_ID = "VITE_FIREBASE_PROJECT_ID";
const APP_ID = "VITE_FIREBASE_APP_ID";
const FUNCTIONS_REGION = "VITE_FUNCTIONS_REGION";

/**
 * Values that mean "nobody filled this in".
 *
 * Deliberately a small list of things that are never real configuration. It is
 * matched case-insensitively against the whole trimmed value, or as a substring
 * for the bracket and `your` forms that come from copying a template. Kept tight
 * on purpose: a real Firebase API key is opaque, and a broad rule would
 * eventually reject one for containing an unlucky substring.
 */
const PLACEHOLDER_EXACT = new Set([
  "changeme",
  "change-me",
  "todo",
  "tbd",
  "placeholder",
  "undefined",
  "null",
  "none",
  "xxx",
  "xxxx",
  "xxxxxxxx",
]);

function isPlaceholder(value: string): boolean {
  const lower = value.toLowerCase();

  if (PLACEHOLDER_EXACT.has(lower)) {
    return true;
  }
  if (lower.includes("<") || lower.includes(">")) {
    return true;
  }
  // "your-api-key", "YOUR_PROJECT_ID": the shape every template ships with.
  return lower.startsWith("your-") || lower.startsWith("your_");
}

function required(env: Record<string, unknown>, key: string): string {
  const raw = env[key];

  if (typeof raw !== "string") {
    throw new Error(
      `${key} is missing. All four VITE_FIREBASE_* values are required for a production build.`,
    );
  }

  const value = raw.trim();
  if (value === "") {
    throw new Error(`${key} is blank.`);
  }
  if (isPlaceholder(value)) {
    throw new Error(`${key} still holds a placeholder value.`);
  }

  return value;
}

/**
 * A bare host, because that is what Firebase Auth expects.
 *
 * `https://...` or a trailing slash here produces a redirect handler URL that
 * silently never matches, and the popup fails with nothing useful to read.
 */
const BARE_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/** `1:<sender>:web:<hash>`. An Android or iOS app id here would be the wrong app. */
const WEB_APP_ID = /^1:\d+:web:[A-Za-z0-9-]+$/;

/** A Cloud Functions region name, such as `us-central1` or `europe-west3`. */
const REGION = /^[a-z]+-[a-z]+\d+$/;

function functionsRegion(env: Record<string, unknown>): string {
  const raw = env[FUNCTIONS_REGION];
  if (raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    return DEFAULT_FUNCTIONS_REGION;
  }
  if (typeof raw !== "string" || !REGION.test(raw.trim())) {
    throw new Error(`${FUNCTIONS_REGION} must be a region name such as ${DEFAULT_FUNCTIONS_REGION}.`);
  }
  return raw.trim();
}

export function readFirebaseConfig(
  env: Record<string, unknown>,
): FirebaseBrowserConfig {
  const apiKey = required(env, API_KEY);
  const authDomain = required(env, AUTH_DOMAIN);
  const projectId = required(env, PROJECT_ID);
  const appId = required(env, APP_ID);

  if (!BARE_HOST.test(authDomain)) {
    throw new Error(
      `${AUTH_DOMAIN} must be a bare host such as your-project.firebaseapp.com, with no scheme or path.`,
    );
  }
  if (!WEB_APP_ID.test(appId)) {
    throw new Error(`${APP_ID} must be a Firebase web app id of the form 1:...:web:....`);
  }

  return { apiKey, authDomain, projectId, appId, functionsRegion: functionsRegion(env) };
}

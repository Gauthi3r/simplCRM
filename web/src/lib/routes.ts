/**
 * Route builders and query-string parsing.
 *
 * The list filters and sort live in the URL so a refresh and a shared link both
 * restore the same screen. Every parser falls back to the documented default
 * rather than trusting the string it was handed.
 *
 * The list query is the only URL state, which is why `buildCustomerSearch` can
 * be the one writer of a customer link's query string.
 */

import type { CustomerQuery } from "@/lib/types";

/**
 * Every path the app owns. Three destinations in the nav, in this order:
 * Home, Growth, Customers. Settings and Connect open from the avatar menu,
 * never the nav.
 */
export const routes = {
  signIn: "/sign-in",
  home: "/home",
  growth: "/growth",
  customers: "/customers",
  customer: (accountId: string) => `/customers/${encodeURIComponent(accountId)}`,
  settings: "/settings",
  offline: "/offline",
  connect: "/connect",
} as const;

export const DEFAULT_CUSTOMER_QUERY: CustomerQuery = {
  query: "",
  commercial: "all",
  health: "all",
  sort: "attention",
};

const COMMERCIALS = new Set(["all", "trial", "paying", "lapsed"]);
// The health options the filter offers. The API also accepts `active` and
// `never_active`; the list screen does not filter by them.
const HEALTHS = new Set(["all", "quiet", "dormant"]);
const SORTS = new Set(["attention", "newest", "activity", "name"]);

function pick<T extends string>(
  value: string | null,
  allowed: Set<string>,
  fallback: T,
): T {
  return value && allowed.has(value) ? (value as T) : fallback;
}

export function parseCustomerQuery(search: string): CustomerQuery {
  const params = new URLSearchParams(search);

  return {
    query: params.get("q") ?? DEFAULT_CUSTOMER_QUERY.query,
    commercial: pick(
      params.get("commercial"),
      COMMERCIALS,
      DEFAULT_CUSTOMER_QUERY.commercial,
    ),
    health: pick(params.get("health"), HEALTHS, DEFAULT_CUSTOMER_QUERY.health),
    sort: pick(params.get("sort"), SORTS, DEFAULT_CUSTOMER_QUERY.sort),
  };
}

/** Only non-default values are written, so a clean list has a clean URL. */
export function buildCustomerSearch(query: CustomerQuery): string {
  const params = new URLSearchParams();

  if (query.query.trim()) {
    params.set("q", query.query.trim());
  }
  if (query.commercial !== "all") {
    params.set("commercial", query.commercial);
  }
  if (query.health !== "all") {
    params.set("health", query.health);
  }
  if (query.sort !== "attention") {
    params.set("sort", query.sort);
  }

  const search = params.toString();
  return search ? `?${search}` : "";
}

/** Query-param name for the offline return path. One home, used in two places. */
export const RETURN_PARAM = "return";

/**
 * A dummy origin for the URL parser.
 *
 * Resolving the candidate against a known base is what turns "does this look
 * internal" into "does this actually resolve to our own origin". String prefix
 * checks alone kept letting things through: `/\evil.example` starts with a
 * single slash and has no colon, and browsers still treat the backslash as a
 * path separator, so it navigates off-site.
 */
const INTERNAL_ORIGIN = "https://portal.invalid";

/**
 * Accept an internal absolute path and reject everything else.
 *
 * This value round-trips through a query string, so it is attacker-authored by
 * assumption and it is handed straight to `navigate`. Unchecked, it is an open
 * redirect on the domain the operator signs in on.
 *
 * Rejected shapes, and why each one is here rather than assumed impossible:
 *
 * - CR or LF anywhere in the *untrimmed* value. Trimming first would silently
 *   accept `"\r/home"` and `"/home\n"`, which are log and header injection.
 * - A backslash. Browsers normalise it to `/`, so `/\evil.example` is a
 *   protocol-relative URL wearing a single slash.
 * - A fragment. It carries no routing meaning here, and `/offline#loop` was
 *   getting past the recursion check.
 * - Anything that does not resolve back to our own origin, which covers
 *   `//host`, every `scheme:` and anything malformed enough to fail parsing.
 * - `/offline` in any form, including a query, a fragment or a trailing slash:
 *   Retry would land back on the screen it is trying to leave.
 *
 * Returns a canonical `pathname + search`, so callers cannot smuggle anything
 * through in a part of the URL that was never inspected.
 */
export function sanitizeReturnPath(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;

  // Deliberately before any trim.
  if (/[\r\n]/.test(raw)) return null;
  if (raw.includes("\\")) return null;
  if (raw.includes("#")) return null;

  const value = raw.trim();

  if (!value.startsWith("/")) return null;
  if (value.startsWith("//")) return null;

  let url: URL;
  try {
    url = new URL(value, INTERNAL_ORIGIN);
  } catch {
    return null;
  }

  if (url.origin !== INTERNAL_ORIGIN) return null;

  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path === routes.offline) return null;

  return `${url.pathname}${url.search}`;
}

export function parseReturnPath(search: string): string | null {
  return sanitizeReturnPath(new URLSearchParams(search).get(RETURN_PARAM));
}

/**
 * The offline URL, remembering a safe place to come back to.
 *
 * Sanitised here rather than trusted from the caller: callers build this from
 * the live route, but this is the function that decides what lands in a URL, so
 * the check belongs at the boundary it protects.
 */
export function buildOfflineHref(from: string | null | undefined): string {
  const safe = sanitizeReturnPath(from);

  return safe
    ? `${routes.offline}?${RETURN_PARAM}=${encodeURIComponent(safe)}`
    : routes.offline;
}

/**
 * The connection request id on `/connect?request=…`, or null.
 *
 * The server mints exactly this shape (32 random bytes, base64url), so
 * anything else is a link that was edited or truncated, and is refused here
 * rather than sent to the server as a question it will only say no to.
 */
export function parseConnectionRequestId(search: string): string | null {
  const value = new URLSearchParams(search).get("request");
  return value !== null && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

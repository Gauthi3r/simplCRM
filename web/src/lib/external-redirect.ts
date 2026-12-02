/**
 * Navigating the app's own tab away, which only the consent screen does.
 *
 * After Approve or Deny the browser goes back to the app that asked. The
 * server decided where that is: registration only accepts an exact callback
 * on its allowlist (Claude's, Cursor's, a loopback port, or one added in
 * `mcp.extraRedirectUris` in the functions config), and the request the
 * screen shows carries that address's origin as `returnsTo`. That check is
 * the real one, and this module keeps no list of its own, so an address the
 * configuration adds works here with no second edit.
 *
 * What this module does is a last check at the moment of leaving: the
 * address must be on exactly the origin the operator was shown, never a
 * scheme that runs code or reads local files, and plain http only on
 * loopback. A bug upstream therefore cannot turn the app into a
 * `javascript:` navigation, or send a code somewhere the screen did not name.
 */

import type { ConnectionReturnKind } from "@/lib/types";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Schemes a redirect may never use, whatever the server says. */
const FORBIDDEN_SCHEMES: ReadonlySet<string> = new Set([
  "javascript:",
  "data:",
  "vbscript:",
  "file:",
  "blob:",
  "about:",
  "ftp:",
  "ws:",
  "wss:",
]);

/**
 * The origin of an address as the server names it: `URL.origin` for http and
 * https, and scheme plus host for an app's own scheme, whose `origin` is the
 * string "null".
 */
export function returnOriginOf(url: URL): string {
  return url.origin !== "null" ? url.origin : `${url.protocol}//${url.host}`;
}

/**
 * The address to leave for, canonicalised, or null when it is not one.
 * `returnsTo` is the origin the server reported for this request.
 */
export function safeExternalRedirect(raw: unknown, returnsTo: string): string | null {
  if (typeof raw !== "string" || /[\r\n\t\\]/.test(raw)) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.username !== "" || url.password !== "" || FORBIDDEN_SCHEMES.has(url.protocol)) {
    return null;
  }
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    return null;
  }
  if (returnOriginOf(url) !== returnsTo) {
    return null;
  }
  return url.href;
}

/**
 * Who the return address belongs to, in words the operator can check, and a
 * warning when it is not one of the callbacks the CRM allows on its own.
 *
 * An address allowed only because the CRM's configuration added it
 * (`configured`) still gets a warning: it is legitimate when the operator
 * added it on purpose, and the warning says so, but an attacker's request
 * returning to the same address looks identical, so the operator should
 * know which app that is before approving.
 */
export function describeReturnAddress(
  returnsTo: string,
  kind: ConnectionReturnKind,
): { host: string; label: string; warning: string | null } {
  let url: URL;
  try {
    url = new URL(returnsTo);
  } catch {
    return {
      host: returnsTo,
      label: "An address the CRM cannot read",
      warning:
        "This request returns somewhere the CRM does not normally send approvals. Deny it unless you know why.",
    };
  }

  // Shown with its scheme when it is not a website, so an app's own scheme
  // cannot be mistaken for a site of the same name.
  const host =
    url.protocol === "https:" || url.protocol === "http:" ? url.host : returnOriginOf(url);

  switch (kind) {
    case "claude":
      return { host, label: "Claude", warning: null };
    case "cursor":
      return { host, label: "Cursor", warning: null };
    case "loopback":
      return { host, label: "An app on this computer", warning: null };
    case "configured":
      return {
        host,
        label: "An app your CRM's configuration allows",
        warning:
          "This request returns to an address added in your CRM's configuration, not to Claude, Cursor or this computer. Approve it only if you know which app that is.",
      };
  }
}

/**
 * The one call that navigates away. An object rather than a bare function so
 * a test can replace it: jsdom does not implement navigation.
 */
export const externalNavigation = {
  assign(url: string): void {
    window.location.assign(url);
  },
};

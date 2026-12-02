/**
 * The operator gate.
 *
 * Whoever passes this can read every customer record, so four conditions
 * have to hold: the caller is authenticated with a non-blank uid, their
 * verified token carries an address on `config.operatorEmails`, the address
 * is verified, and the account carries the `crmAdmin` custom claim set to
 * exactly `true` (`scripts/set-admin-claim.mjs`).
 *
 * The list of addresses lives in code (`../config`) on purpose. An
 * environment variable, a config document or a request field would each turn
 * "who may read every customer" into something that can change without a
 * code review, and two of the three without a deploy. The claim is the
 * second key: being on the list is not enough until someone with project
 * access has also set it.
 *
 * Every failed check after authentication returns the same code and the same
 * message. Distinguishing "wrong address" from "missing claim" would tell a
 * caller which half of the gate they had already cleared, and there is
 * nothing a legitimate caller could do with the difference.
 *
 * The claim is compared with `=== true`, never for truthiness. A custom claim
 * is arbitrary JSON someone set by hand or copied from another project, so
 * `"false"`, `1` and `{}` are all realistic values and all truthy.
 *
 * This module holds no state, reads no clock and imports no Admin SDK, so the
 * gate is exercised in a plain node test.
 */

import { HttpsError } from "firebase-functions/v2/https";

/**
 * One message for every authorisation failure. It names neither the check
 * that failed nor an address that would have passed.
 */
const NOT_AN_OPERATOR = "This account is not allowed to use the CRM.";

const NOT_SIGNED_IN = "Sign in to use the CRM.";

function normalise(address: string): string {
  return address.trim().toLowerCase();
}

export function assertCrmAdmin(
  auth: { uid: string; token: Record<string, unknown> } | null,
  operatorEmails: readonly string[],
): { uid: string; email: string } {
  if (auth === null) {
    throw new HttpsError("unauthenticated", NOT_SIGNED_IN);
  }

  // Typed as a string by the callable runtime, checked anyway: this is the
  // value every downstream write is keyed on, and `.trim()` on a non-string
  // would throw rather than reject.
  const { uid } = auth;
  if (typeof uid !== "string" || uid.trim() === "") {
    throw new HttpsError("unauthenticated", NOT_SIGNED_IN);
  }

  const { token } = auth;
  if (typeof token !== "object" || token === null) {
    throw new HttpsError("permission-denied", NOT_AN_OPERATOR);
  }

  const email = token.email;
  const allowed = new Set(operatorEmails.map(normalise).filter((address) => address !== ""));
  if (typeof email !== "string" || !allowed.has(normalise(email))) {
    throw new HttpsError("permission-denied", NOT_AN_OPERATOR);
  }

  // Both exactly `true`. A verified-email flag that arrived as the string
  // "false" is truthy, and is exactly what a token minted elsewhere looks like.
  if (token.email_verified !== true) {
    throw new HttpsError("permission-denied", NOT_AN_OPERATOR);
  }
  if (token.crmAdmin !== true) {
    throw new HttpsError("permission-denied", NOT_AN_OPERATOR);
  }

  // The uid is returned exactly as it arrived: it is an opaque key, and a
  // trimmed copy would be a second spelling of the same account. The address
  // is returned normalised.
  return { uid, email: normalise(email) };
}

/**
 * The claims to write when granting the operator role.
 *
 * Custom claims are replaced wholesale by `setCustomUserClaims`, not merged,
 * so writing `{ crmAdmin: true }` on its own would silently drop anything
 * else the account already carried. This builds the full replacement object
 * instead, from own enumerable keys only.
 */
export function mergeCrmAdminClaims(existing: Record<string, unknown> | undefined): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  // `null` is outside the declared type and inside the realm of a live Admin
  // SDK response, and allowing for it costs one comparison.
  if (existing !== undefined && existing !== null) {
    for (const key of Object.keys(existing)) {
      Object.defineProperty(merged, key, {
        value: existing[key],
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  // Last, so an existing `crmAdmin` of any shape is replaced rather than kept.
  merged.crmAdmin = true;
  return merged;
}

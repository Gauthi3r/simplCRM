/**
 * The operator gate.
 *
 * This is the only thing standing between a signed-in user of the product and
 * every customer's record, so the tests are written as a decision table rather
 * than as a handful of happy and sad paths. Four independent conditions have to
 * hold (a non-blank UID, an address on the operator list, a verified email, and the
 * `crmAdmin` claim) and each one is checked here on its own and in the two
 * shapes that actually reach a security check in the wild: absent, and present
 * but wrong in a way that is truthy.
 *
 * The truthy-but-wrong cases are the point. `email_verified: "false"` is a
 * string and therefore truthy, so a gate written with `if (token.email_verified)`
 * would admit it. So would `crmAdmin: 1`. Both are exactly what a hand-edited
 * custom claim or a token from another project looks like.
 *
 * Two properties are asserted across the whole table rather than per case.
 * Every authorisation failure carries the same code and the same message, so
 * the response cannot be used to work out which of the three token checks
 * failed; and a caller who gets through receives their own UID back unchanged,
 * because everything downstream keys audit writes on it.
 *
 *   cd functions && npm run build && node --test lib/crm/auth.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpsError } from "firebase-functions/v2/https";

import { assertCrmAdmin, mergeCrmAdminClaims } from "./auth";

// ---------- fixtures ----------

const ADMIN_EMAIL = "ops@example.com";
const OPERATOR_EMAILS = ["owner@example.com", ADMIN_EMAIL];
const ADMIN_UID = "crm-admin-uid";

/** The parameter type, taken from the function so the two cannot drift. */
type CrmAuth = Parameters<typeof assertCrmAdmin>[0];

function token(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    email: ADMIN_EMAIL,
    email_verified: true,
    crmAdmin: true,
    ...overrides,
  };
}

function auth(overrides: { uid?: string; token?: Record<string, unknown> } = {}): CrmAuth {
  return {
    uid: overrides.uid ?? ADMIN_UID,
    token: overrides.token ?? token(),
  };
}

/** A token with a key genuinely absent rather than present and undefined. */
function tokenWithout(key: string): Record<string, unknown> {
  const claims = token();
  delete claims[key];
  return claims;
}

function rejectionOf(input: CrmAuth): HttpsError {
  try {
    assertCrmAdmin(input, OPERATOR_EMAILS);
  } catch (error) {
    assert.ok(error instanceof HttpsError, "expected an HttpsError");
    return error;
  }
  return assert.fail("expected assertCrmAdmin to reject");
}

/**
 * Every way of failing an authorisation check, as one table.
 *
 * Named so a failure report says which shape got through rather than which
 * array index did.
 */
const PERMISSION_DENIED_CASES: ReadonlyArray<{ name: string; input: CrmAuth }> = [
  { name: "email key absent", input: auth({ token: tokenWithout("email") }) },
  { name: "email undefined", input: auth({ token: token({ email: undefined }) }) },
  { name: "email null", input: auth({ token: token({ email: null }) }) },
  { name: "email is a number", input: auth({ token: token({ email: 42 }) }) },
  { name: "email is an object", input: auth({ token: token({ email: { address: ADMIN_EMAIL } }) }) },
  { name: "email is an array", input: auth({ token: token({ email: [ADMIN_EMAIL] }) }) },
  { name: "wrong email", input: auth({ token: token({ email: "someone@example.com" }) }) },
  { name: "lookalike domain", input: auth({ token: token({ email: "ops@examp1e.com" }) }) },
  { name: "email with an internal space", input: auth({ token: token({ email: "ops @example.com" }) }) },
  { name: "email_verified key absent", input: auth({ token: tokenWithout("email_verified") }) },
  { name: "email_verified false", input: auth({ token: token({ email_verified: false }) }) },
  { name: "email_verified \"true\"", input: auth({ token: token({ email_verified: "true" }) }) },
  { name: "email_verified \"false\"", input: auth({ token: token({ email_verified: "false" }) }) },
  { name: "email_verified 1", input: auth({ token: token({ email_verified: 1 }) }) },
  { name: "email_verified {}", input: auth({ token: token({ email_verified: {} }) }) },
  { name: "crmAdmin key absent", input: auth({ token: tokenWithout("crmAdmin") }) },
  { name: "crmAdmin false", input: auth({ token: token({ crmAdmin: false }) }) },
  { name: "crmAdmin \"true\"", input: auth({ token: token({ crmAdmin: "true" }) }) },
  { name: "crmAdmin 1", input: auth({ token: token({ crmAdmin: 1 }) }) },
  { name: "crmAdmin {}", input: auth({ token: token({ crmAdmin: {} }) }) },
  { name: "crmAdmin []", input: auth({ token: token({ crmAdmin: [] }) }) },
  { name: "no claims at all", input: auth({ token: {} }) },
];

// ---------- assertCrmAdmin ----------

describe("assertCrmAdmin authentication", () => {
  it("rejects a missing caller as unauthenticated", () => {
    const error = rejectionOf(null);
    assert.equal(error.code, "unauthenticated");
  });

  it("rejects an empty UID as unauthenticated", () => {
    const error = rejectionOf(auth({ uid: "" }));
    assert.equal(error.code, "unauthenticated");
  });

  it("rejects a whitespace-only UID as unauthenticated", () => {
    const error = rejectionOf(auth({ uid: "   " }));
    assert.equal(error.code, "unauthenticated");
  });

  it("rejects a UID that is not a string as unauthenticated", () => {
    // Only reachable from a hand-assembled caller: the callable runtime types
    // `uid` as a string. Checked anyway, because this is a security boundary
    // and `"".trim()` on a number would throw rather than reject.
    const error = rejectionOf({ uid: 7 as unknown as string, token: token() });
    assert.equal(error.code, "unauthenticated");
  });

  it("does not reveal the admin address to an unauthenticated caller", () => {
    assert.equal(rejectionOf(null).message.includes(ADMIN_EMAIL), false);
  });
});

describe("assertCrmAdmin authorisation", () => {
  for (const { name, input } of PERMISSION_DENIED_CASES) {
    it(`rejects ${name} with permission-denied`, () => {
      assert.equal(rejectionOf(input).code, "permission-denied");
    });
  }

  it("gives every authorisation failure the same message", () => {
    const messages = new Set(PERMISSION_DENIED_CASES.map(({ input }) => rejectionOf(input).message));
    assert.equal(
      messages.size,
      1,
      `expected one shared message, got ${[...messages].join(" | ")}`,
    );
  });

  it("never names the failed check or the admin address", () => {
    for (const { name, input } of PERMISSION_DENIED_CASES) {
      const { message } = rejectionOf(input);
      for (const leak of [ADMIN_EMAIL, "email_verified", "crmAdmin", "claim", "verified"]) {
        assert.equal(message.includes(leak), false, `${name} leaked "${leak}"`);
      }
    }
  });
});

describe("assertCrmAdmin acceptance", () => {
  it("accepts an address on the list and returns the UID unchanged", () => {
    assert.deepEqual(assertCrmAdmin(auth(), OPERATOR_EMAILS), { uid: ADMIN_UID, email: ADMIN_EMAIL });
  });

  it("accepts surrounding whitespace", () => {
    const result = assertCrmAdmin(auth({ token: token({ email: "  ops@example.com \n" }) }), OPERATOR_EMAILS);
    assert.equal(result.email, ADMIN_EMAIL);
  });

  it("accepts mixed letter case", () => {
    const result = assertCrmAdmin(auth({ token: token({ email: "Ops@Example.COM" }) }), OPERATOR_EMAILS);
    assert.equal(result.email, ADMIN_EMAIL);
  });

  it("returns the normalised address, not the token's spelling", () => {
    const result = assertCrmAdmin(auth({ token: token({ email: " OPS@EXAMPLE.COM " }) }), OPERATOR_EMAILS);
    assert.equal(result.email, ADMIN_EMAIL);
  });

  it("accepts any address on the list, and nobody when the list is empty", () => {
    assert.equal(assertCrmAdmin(auth({ token: token({ email: "owner@example.com" }) }), OPERATOR_EMAILS).email, "owner@example.com");
    assert.throws(() => assertCrmAdmin(auth(), []), (error: unknown) => error instanceof HttpsError && error.code === "permission-denied");
    assert.throws(() => assertCrmAdmin(auth(), ["  "]), (error: unknown) => error instanceof HttpsError && error.code === "permission-denied");
  });

  it("does not trim the UID it returns", () => {
    // A UID is an opaque key, not a display value. Trimming one would create a
    // second spelling of the same account and split its audit trail.
    const result = assertCrmAdmin(auth({ uid: " padded-uid " }), OPERATOR_EMAILS);
    assert.equal(result.uid, " padded-uid ");
  });

  it("ignores unrelated claims", () => {
    const result = assertCrmAdmin(
      auth({ token: token({ name: "Ops Person", iss: "https://example.com", admin: false }) }),
      OPERATOR_EMAILS,
    );
    assert.equal(result.uid, ADMIN_UID);
  });
});

// ---------- mergeCrmAdminClaims ----------

describe("mergeCrmAdminClaims", () => {
  it("turns no existing claims into the administrator claim alone", () => {
    assert.deepEqual(mergeCrmAdminClaims(undefined), { crmAdmin: true });
  });

  it("preserves every existing claim", () => {
    const existing = { stripeRole: "operator", tenant: "acme", nested: { keep: true } };
    assert.deepEqual(mergeCrmAdminClaims(existing), {
      stripeRole: "operator",
      tenant: "acme",
      nested: { keep: true },
      crmAdmin: true,
    });
  });

  it("returns a new object", () => {
    const existing = { tenant: "acme" };
    assert.notEqual(mergeCrmAdminClaims(existing), existing);
  });

  it("never mutates its input", () => {
    const existing: Record<string, unknown> = { tenant: "acme", crmAdmin: false };
    mergeCrmAdminClaims(existing);
    assert.deepEqual(existing, { tenant: "acme", crmAdmin: false });
  });

  it("replaces a false administrator claim", () => {
    assert.deepEqual(mergeCrmAdminClaims({ crmAdmin: false }), { crmAdmin: true });
  });

  it("replaces a malformed administrator claim", () => {
    for (const malformed of ["true", 1, {}, [], null]) {
      assert.deepEqual(mergeCrmAdminClaims({ crmAdmin: malformed }), { crmAdmin: true });
    }
  });

  it("changes no other property while replacing the claim", () => {
    assert.deepEqual(mergeCrmAdminClaims({ crmAdmin: "yes", tenant: "acme" }), {
      crmAdmin: true,
      tenant: "acme",
    });
  });

  it("copies own enumerable keys only", () => {
    // Custom claims are serialised to JSON, so an inherited property would be
    // silently dropped by the Admin SDK anyway. Dropping it here instead means
    // what the caller sees is what gets written.
    const existing: Record<string, unknown> = Object.create({ inherited: "no" });
    existing.tenant = "acme";
    assert.deepEqual(mergeCrmAdminClaims(existing), { tenant: "acme", crmAdmin: true });
  });

  it("preserves an own enumerable __proto__ claim without mutating the input", () => {
    const existing = JSON.parse('{"__proto__":"kept","other":1}') as Record<string, unknown>;
    const merged = mergeCrmAdminClaims(existing);

    assert.notEqual(merged, existing);
    assert.equal(Object.hasOwn(merged, "__proto__"), true);
    assert.equal(merged.__proto__, "kept");
    assert.equal(merged.other, 1);
    assert.equal(merged.crmAdmin, true);
    assert.equal(Object.hasOwn(existing, "__proto__"), true);
    assert.equal(existing.__proto__, "kept");
    assert.equal(existing.other, 1);
    assert.equal(existing.crmAdmin, undefined);
  });

  it("survives a null where the type promises undefined", () => {
    // `customClaims` comes back from the Admin SDK as `undefined` when unset,
    // but this runs against a live account and a null would otherwise throw
    // halfway through a claim write.
    assert.deepEqual(mergeCrmAdminClaims(null as unknown as undefined), { crmAdmin: true });
  });
});

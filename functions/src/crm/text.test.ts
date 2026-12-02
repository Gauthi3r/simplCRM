/**
 * The shared text checks: what a log line may say about an error, and the
 * characters a client name may not hold.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { failureSummary, hasControlCharacter, hasInvisibleOrBidiCharacter } from "./text";

describe("failureSummary", () => {
  it("keeps the class and the code, never the message or the stack", () => {
    const error = Object.assign(new Error("5 NOT_FOUND: projects/p/databases/(default)/documents/crmAccounts/uid-1"), {
      code: 5,
    });
    const summary = failureSummary(error);
    assert.deepEqual(summary, { kind: "Error", code: "5" });
    assert.doesNotMatch(JSON.stringify(summary), /crmAccounts|uid-1|documents/);
  });

  it("keeps an Auth code and drops a code that could carry a path", () => {
    assert.equal(failureSummary(Object.assign(new Error("x"), { code: "auth/user-not-found" })).code, "auth/user-not-found");
    assert.equal(failureSummary(Object.assign(new Error("x"), { code: "crmAccounts/uid-1" })).code, null);
    assert.equal(failureSummary(new TypeError("boom")).kind, "TypeError");
    assert.deepEqual(failureSummary("a string thrown"), { kind: "string", code: null });
    assert.deepEqual(failureSummary(null), { kind: "object", code: null });
  });
});

describe("hasInvisibleOrBidiCharacter", () => {
  it("finds C1 controls, zero-width characters and bidirectional controls", () => {
    for (const code of [0x80, 0x9f, 0x200b, 0x200d, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069]) {
      assert.equal(hasInvisibleOrBidiCharacter(`Claude${String.fromCodePoint(code)}`), true, code.toString(16));
    }
  });

  it("passes ordinary text, accents and emoji", () => {
    for (const text of ["Claude", "Agent für Kunden", "Équipe", "café ☕", "日本語"]) {
      assert.equal(hasInvisibleOrBidiCharacter(text), false, text);
    }
  });

  it("leaves C0 controls to hasControlCharacter", () => {
    assert.equal(hasControlCharacter("a\nb"), true);
    assert.equal(hasInvisibleOrBidiCharacter("a\nb"), false);
  });
});

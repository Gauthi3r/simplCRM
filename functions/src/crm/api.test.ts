/**
 * The one CRM API entry point.
 *
 * Everything the web app can ask for arrives here as a single untyped `data`
 * object from a browser, so this file is written as an attack surface rather
 * than as a router. Three properties carry most of the weight.
 *
 * **Authorisation runs before anything else.** Not before the store call:
 * before the *parse*. An unauthorised caller must not be able to learn which
 * operations exist, which account ids are well-formed, or which query fields
 * are accepted. The tests pair every rejected caller with every operation,
 * and with deliberately malformed data, and assert that the authorisation
 * error is what comes back and that no dependency was touched.
 *
 * **Unknown keys are rejected, never ignored.** A silently dropped field reads
 * to the caller as a filter that was applied.
 *
 * **Errors are translated, never forwarded.** An `HttpsError` raised on
 * purpose passes through; any other throw becomes one generic `internal`, so
 * no stack trace, document path or provider string reaches the browser.
 *
 *   cd functions && npm run build && node --test lib/crm/api.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpsError } from "firebase-functions/v2/https";

import { CRM_OPERATIONS, dispatchCrmApi, type CrmApiDependencies } from "./api";
import { FIXTURE_TIME_ZONE, recordingCrm, type CrmCall } from "./mcp-fixtures";

const ADMIN_EMAIL = "ops@example.com";
const ADMIN_UID = "crm-admin-uid";
const NOW = new Date("2026-08-24T12:00:00.000Z");

type Caller = Parameters<typeof dispatchCrmApi>[0]["auth"];

function adminToken(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { email: ADMIN_EMAIL, email_verified: true, crmAdmin: true, ...overrides };
}

/** A caller shaped like the one the callable runtime supplies. */
function admin(overrides: { uid?: string; token?: Record<string, unknown> } = {}): Caller {
  return {
    uid: overrides.uid ?? ADMIN_UID,
    token: (overrides.token ?? adminToken()) as NonNullable<Caller>["token"],
    rawToken: "unused-in-these-tests",
  };
}

/** The shape `./mcp-oauth` mints: 32 random bytes, base64url. */
const REQUEST_ID = "r".repeat(43);

/** A valid request for every operation the dispatcher knows. */
const EVERY_OPERATION: Record<string, Record<string, unknown>> = {
  session: { operation: "session" },
  today: { operation: "today" },
  listCustomers: { operation: "listCustomers", query: { sort: "name" } },
  getCustomer: { operation: "getCustomer", accountId: "acct-1" },
  settings: { operation: "settings" },
  status: { operation: "status" },
  createNote: { operation: "createNote", accountId: "acct-1", body: "A note" },
  addFollowUp: {
    operation: "addFollowUp",
    accountId: "acct-1",
    title: "Call",
    reason: "Ask about setup",
    dueAt: "2026-08-25T12:00:00.000Z",
  },
  completeFollowUp: { operation: "completeFollowUp", accountId: "acct-1", followUpId: "fu-1" },
  growthHistory: { operation: "growthHistory" },
  revenueStatus: { operation: "revenueStatus" },
  describeMcpConnection: { operation: "describeMcpConnection", requestId: REQUEST_ID },
  approveMcpConnection: { operation: "approveMcpConnection", requestId: REQUEST_ID },
  denyMcpConnection: { operation: "denyMcpConnection", requestId: REQUEST_ID },
  listMcpConnections: { operation: "listMcpConnections" },
  revokeMcpConnection: { operation: "revokeMcpConnection", grantId: REQUEST_ID },
};

/** What the dispatcher reported as unexpected, instead of the server log. */
const reportedFailures: Array<{ operation: string | null; error: unknown }> = [];

function store(fail?: () => unknown): { calls: CrmCall[]; dependencies: CrmApiDependencies } {
  const crm = recordingCrm(fail === undefined ? {} : { fail });
  return {
    calls: crm.calls,
    dependencies: { ...crm.dependencies, operatorEmails: [ADMIN_EMAIL, "second@example.org"] },
  };
}

function dispatch(args: { auth?: Caller; data: unknown; dependencies: CrmApiDependencies; via?: "portal" | "agent" }) {
  return dispatchCrmApi({
    auth: args.auth,
    data: args.data,
    now: NOW,
    dependencies: args.dependencies,
    via: args.via,
    reportFailure: (operation, error) => reportedFailures.push({ operation, error }),
  });
}

async function rejectionOf(run: () => Promise<unknown>): Promise<HttpsError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof HttpsError, `expected an HttpsError, got ${String(error)}`);
    return error;
  }
  return assert.fail("expected the dispatcher to reject");
}

describe("the operation list", () => {
  it("has a valid request fixture for every operation, and no more", () => {
    assert.deepEqual([...CRM_OPERATIONS].sort(), Object.keys(EVERY_OPERATION).sort());
  });

  it("answers every valid request as the operator", async () => {
    for (const [operation, data] of Object.entries(EVERY_OPERATION)) {
      const { calls, dependencies } = store();
      await dispatch({ auth: admin(), data, dependencies });
      // Session answers from the token alone; everything else reaches one store method.
      assert.equal(calls.length, operation === "session" ? 0 : 1, operation);
    }
  });
});

describe("authorisation ordering", () => {
  it("rejects a caller with no auth on every operation", async () => {
    for (const data of Object.values(EVERY_OPERATION)) {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() => dispatch({ auth: undefined, data, dependencies }));
      assert.equal(error.code, "unauthenticated", `for ${JSON.stringify(data)}`);
      assert.deepEqual(calls, [], `a dependency ran for ${JSON.stringify(data)}`);
    }
  });

  it("rejects a signed-in user who is not an operator on every operation", async () => {
    for (const data of Object.values(EVERY_OPERATION)) {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() =>
        dispatch({ auth: admin({ uid: "user-uid", token: adminToken({ email: "user@example.com" }) }), data, dependencies }),
      );
      assert.equal(error.code, "permission-denied", `for ${JSON.stringify(data)}`);
      assert.deepEqual(calls, [], `a dependency ran for ${JSON.stringify(data)}`);
    }
  });

  it("rejects an operator without the claim before validating anything", async () => {
    const { calls, dependencies } = store();
    const error = await rejectionOf(() =>
      dispatch({ auth: admin({ token: adminToken({ crmAdmin: false }) }), data: { operation: "banana" }, dependencies }),
    );
    assert.equal(error.code, "permission-denied");
    assert.deepEqual(calls, []);
  });

  it("checks the operator list from the dependencies, not a constant", async () => {
    const { calls, dependencies } = store();
    await dispatch({
      auth: admin({ token: adminToken({ email: "Second@Example.org" }) }),
      data: { operation: "today" },
      dependencies,
    });
    assert.equal(calls.length, 1);

    const error = await rejectionOf(() =>
      dispatch({ auth: admin(), data: { operation: "today" }, dependencies: { ...dependencies, operatorEmails: [] } }),
    );
    assert.equal(error.code, "permission-denied");
  });

  it("answers an unauthorised caller with malformed data with the authorisation error", async () => {
    // A caller who is not the operator must not be told that "banana" is not
    // an operation: that is a fact about the API they are not entitled to.
    const malformed: readonly unknown[] = [
      "not an object",
      42,
      null,
      undefined,
      [],
      { operation: "banana" },
      { operation: "getCustomer", accountId: "../../etc" },
      { operation: "today", extra: true },
    ];
    for (const data of malformed) {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() => dispatch({ auth: undefined, data, dependencies }));
      assert.equal(error.code, "unauthenticated", `for ${JSON.stringify(data)}`);
      assert.deepEqual(calls, []);
    }
  });

  it("never reveals which authorisation check failed", async () => {
    const messages = new Set<string>();
    for (const token of [
      adminToken({ email: "user@example.com" }),
      adminToken({ email_verified: false }),
      adminToken({ crmAdmin: false }),
      {},
    ]) {
      const { dependencies } = store();
      const error = await rejectionOf(() => dispatch({ auth: admin({ token }), data: { operation: "today" }, dependencies }));
      messages.add(error.message);
    }
    assert.equal(messages.size, 1, `expected one message, got ${[...messages].join(" | ")}`);
  });
});

describe("request validation", () => {
  for (const data of ["today", 42, true, false, null, undefined, [], [1, 2]]) {
    it(`rejects ${JSON.stringify(data) ?? "undefined"} as invalid-argument`, async () => {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() => dispatch({ auth: admin(), data, dependencies }));
      assert.equal(error.code, "invalid-argument");
      assert.deepEqual(calls, []);
    });
  }

  it("rejects an unknown, missing or non-string operation", async () => {
    for (const data of [{ operation: "deleteEverything" }, { operation: 1 }, { operation: null }, {}]) {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() => dispatch({ auth: admin(), data, dependencies }));
      assert.equal(error.code, "invalid-argument", JSON.stringify(data));
      assert.deepEqual(calls, []);
    }
  });

  it("exposes no note edit or delete operation", async () => {
    for (const operation of ["editNote", "deleteNote"]) {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() =>
        dispatch({ auth: admin(), data: { operation, accountId: "acct-1", noteId: "note-1" }, dependencies }),
      );
      assert.equal(error.code, "invalid-argument");
      assert.deepEqual(calls, []);
    }
  });

  it("rejects an unknown key on every operation", async () => {
    for (const data of Object.values(EVERY_OPERATION)) {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() => dispatch({ auth: admin(), data: { ...data, extra: true }, dependencies }));
      assert.equal(error.code, "invalid-argument", `for ${JSON.stringify(data)}`);
      assert.deepEqual(calls, [], `a dependency ran for ${JSON.stringify(data)}`);
    }
  });

  it("rejects fields that are the server's to decide", async () => {
    const attempts: readonly Record<string, unknown>[] = [
      { operation: "session", uid: "someone-else" },
      { ...EVERY_OPERATION.createNote, createdByUid: "someone-else" },
      { ...EVERY_OPERATION.addFollowUp, createdVia: "portal" },
      { operation: "approveMcpConnection", requestId: REQUEST_ID, approverUid: "someone-else" },
      { operation: "approveMcpConnection", requestId: REQUEST_ID, redirectUri: "https://evil.example" },
    ];
    for (const data of attempts) {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() => dispatch({ auth: admin(), data, dependencies }));
      assert.equal(error.code, "invalid-argument", JSON.stringify(data));
      assert.deepEqual(calls, []);
    }
  });

  it("rejects every operation with any required key missing", async () => {
    for (const data of Object.values(EVERY_OPERATION)) {
      for (const key of Object.keys(data)) {
        if (key === "operation" || (data.operation === "listCustomers" && key === "query")) {
          continue;
        }
        const partial = { ...data };
        delete partial[key];
        const { calls, dependencies } = store();
        const error = await rejectionOf(() => dispatch({ auth: admin(), data: partial, dependencies }));
        assert.equal(error.code, "invalid-argument", `for ${JSON.stringify(partial)}`);
        assert.deepEqual(calls, []);
      }
    }
  });
});

describe("connection request id validation", () => {
  const REJECTED: ReadonlyArray<[string, unknown]> = [
    ["a number", 42],
    ["null", null],
    ["an object", { requestId: REQUEST_ID }],
    ["blank", ""],
    ["one short", REQUEST_ID.slice(1)],
    ["one long", `${REQUEST_ID}r`],
    ["padded", ` ${REQUEST_ID} `],
    ["a path", `${REQUEST_ID.slice(2)}/..`],
    ["a code rather than a request id", `${REQUEST_ID}.${REQUEST_ID}`],
    ["padding characters", `${REQUEST_ID.slice(1)}=`],
  ];

  for (const operation of ["describeMcpConnection", "approveMcpConnection", "denyMcpConnection"]) {
    for (const [name, requestId] of REJECTED) {
      it(`${operation} rejects ${name}`, async () => {
        const { calls, dependencies } = store();
        const error = await rejectionOf(() => dispatch({ auth: admin(), data: { operation, requestId }, dependencies }));
        assert.equal(error.code, "invalid-argument");
        assert.deepEqual(calls, []);
      });
    }
  }

  it("approves as the authorised operator, never as anyone the request names", async () => {
    const { calls, dependencies } = store();
    await dispatch({ auth: admin(), data: { operation: "approveMcpConnection", requestId: REQUEST_ID }, dependencies });
    assert.deepEqual(calls, [
      { operation: "approveMcpConnection", args: { requestId: REQUEST_ID, approverUid: ADMIN_UID, now: NOW } },
    ]);
  });

  it("routes describe and deny once, with the server clock", async () => {
    for (const operation of ["describeMcpConnection", "denyMcpConnection"] as const) {
      const { calls, dependencies } = store();
      await dispatch({ auth: admin(), data: { operation, requestId: REQUEST_ID }, dependencies });
      assert.deepEqual(calls, [{ operation, args: { requestId: REQUEST_ID, now: NOW } }]);
    }
  });

  for (const [name, grantId] of REJECTED) {
    it(`revokeMcpConnection rejects ${name}`, async () => {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() =>
        dispatch({ auth: admin(), data: { operation: "revokeMcpConnection", grantId }, dependencies }),
      );
      assert.equal(error.code, "invalid-argument");
      assert.deepEqual(calls, []);
    });
  }

  it("lists and revokes connections with the server clock", async () => {
    const listed = store();
    await dispatch({ auth: admin(), data: { operation: "listMcpConnections" }, dependencies: listed.dependencies });
    assert.deepEqual(listed.calls, [{ operation: "listMcpConnections", args: { now: NOW } }]);

    const revoked = store();
    await dispatch({
      auth: admin(),
      data: { operation: "revokeMcpConnection", grantId: REQUEST_ID },
      dependencies: revoked.dependencies,
    });
    assert.deepEqual(revoked.calls, [{ operation: "revokeMcpConnection", args: { grantId: REQUEST_ID, now: NOW } }]);
  });
});

describe("account id validation", () => {
  const REJECTED: ReadonlyArray<{ name: string; accountId: unknown }> = [
    { name: "a number", accountId: 42 },
    { name: "a boolean", accountId: true },
    { name: "null", accountId: null },
    { name: "an object", accountId: { uid: "acct-1" } },
    { name: "an array", accountId: ["acct-1"] },
    { name: "an empty string", accountId: "" },
    { name: "whitespace only", accountId: "   " },
    { name: "a tab and newline only", accountId: "\t\n" },
    { name: "129 characters", accountId: "a".repeat(129) },
    { name: "a slash", accountId: "crmAccounts/acct-1" },
    { name: "a leading slash", accountId: "/acct-1" },
    { name: "a path traversal", accountId: "../users/victim" },
    { name: "a bare dot", accountId: "." },
    { name: "a bare double dot", accountId: ".." },
    { name: "an embedded NUL", accountId: "acct\u00001" },
    { name: "an embedded carriage return", accountId: "acct\r1" },
    { name: "an embedded newline", accountId: "acct\n1" },
    { name: "an embedded DEL", accountId: "acct\u007f1" },
  ];

  for (const { name, accountId } of REJECTED) {
    it(`rejects ${name}`, async () => {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() =>
        dispatch({ auth: admin(), data: { operation: "getCustomer", accountId }, dependencies }),
      );
      assert.equal(error.code, "invalid-argument");
      assert.deepEqual(calls, [], "a rejected id reached the store");
    });
  }

  it("accepts a plain Firebase uid and exactly 128 characters", async () => {
    for (const accountId of ["3sV9pQxLmT2bNc7hRf1KdZ8yWe0A", "u".repeat(128)]) {
      const { calls, dependencies } = store();
      await dispatch({ auth: admin(), data: { operation: "getCustomer", accountId }, dependencies });
      assert.deepEqual(calls, [{ operation: "getCustomer", args: { accountId, now: NOW } }]);
    }
  });

  it("passes the trimmed id to the store, not the padded one", async () => {
    const { calls, dependencies } = store();
    await dispatch({ auth: admin(), data: { operation: "getCustomer", accountId: "  acct-1\t" }, dependencies });
    assert.deepEqual(calls, [{ operation: "getCustomer", args: { accountId: "acct-1", now: NOW } }]);
  });

  it("uses the same validator for every mutation, and for the follow-up id", async () => {
    const requests: readonly Record<string, unknown>[] = [
      { ...EVERY_OPERATION.createNote, accountId: "../victim" },
      { ...EVERY_OPERATION.addFollowUp, accountId: "../victim" },
      { ...EVERY_OPERATION.completeFollowUp, accountId: "../victim" },
      { ...EVERY_OPERATION.completeFollowUp, followUpId: "crmFollowUps/x" },
      { ...EVERY_OPERATION.completeFollowUp, followUpId: ".." },
    ];
    for (const data of requests) {
      const { calls, dependencies } = store();
      const error = await rejectionOf(() => dispatch({ auth: admin(), data, dependencies }));
      assert.equal(error.code, "invalid-argument", JSON.stringify(data));
      assert.deepEqual(calls, []);
    }
  });
});

describe("routing", () => {
  it("answers session from the token and the configured time zone without touching the store", async () => {
    const { calls, dependencies } = store();
    const result = await dispatch({
      auth: admin({ token: adminToken({ email: " OPS@example.com ", name: "  Avery Operator  " }) }),
      data: { operation: "session" },
      dependencies,
    });
    assert.deepEqual(result, {
      signedIn: true,
      uid: ADMIN_UID,
      email: ADMIN_EMAIL,
      displayName: "Avery Operator",
      timeZone: FIXTURE_TIME_ZONE,
    });
    assert.deepEqual(calls, []);
  });

  it("reports whichever time zone the deployment is configured with", async () => {
    const { dependencies } = store();
    const result = await dispatch({
      auth: admin(),
      data: { operation: "session" },
      dependencies: { ...dependencies, timeZone: "Asia/Tokyo" },
    });
    assert.equal((result as { timeZone: string }).timeZone, "Asia/Tokyo");
  });

  it("returns a null display name when the token has no usable one", async () => {
    for (const name of [undefined, null, "", "   ", 42, {}]) {
      const { dependencies } = store();
      const result = await dispatch({ auth: admin({ token: adminToken({ name }) }), data: { operation: "session" }, dependencies });
      assert.equal((result as { displayName: string | null }).displayName, null, `for ${JSON.stringify(name)}`);
    }
  });

  it("routes each read once, with the server clock by identity", async () => {
    const expected: Record<string, string> = {
      today: "today",
      settings: "projectionStatus",
      status: "status",
      growthHistory: "growthHistory",
      revenueStatus: "revenueStatus",
    };
    for (const [operation, method] of Object.entries(expected)) {
      const { calls, dependencies } = store();
      await dispatch({ auth: admin(), data: { operation }, dependencies });
      assert.equal(calls.length, 1, operation);
      assert.equal(calls[0].operation, method);
      assert.equal((calls[0].args as { now: Date }).now, NOW);
    }
  });

  it("passes the list query through untouched: the store is its single validator", async () => {
    const query = { nonsense: true };
    const { calls, dependencies } = store();
    await dispatch({ auth: admin(), data: { operation: "listCustomers", query }, dependencies });
    assert.equal((calls[0].args as { query: unknown }).query, query);

    const bare = store();
    await dispatch({ auth: admin(), data: { operation: "listCustomers" }, dependencies: bare.dependencies });
    assert.deepEqual(bare.calls, [{ operation: "listCustomers", args: { query: undefined, now: NOW } }]);
  });

  it("routes createNote with the authorised uid and the unparsed body", async () => {
    const { calls, dependencies } = store();
    const result = await dispatch({
      auth: admin(),
      data: { operation: "createNote", accountId: "  acct-9  ", body: "  Called today  " },
      dependencies,
    });
    assert.deepEqual(result, { accountId: "acct-9", changedAt: NOW.toISOString(), changed: true });
    assert.deepEqual(calls, [
      { operation: "createNote", args: { accountId: "acct-9", body: "  Called today  ", createdByUid: ADMIN_UID, now: NOW } },
    ]);
  });

  it("routes addFollowUp with every unparsed field, recording where it came from", async () => {
    for (const via of [undefined, "agent"] as const) {
      const { calls, dependencies } = store();
      await dispatch({ auth: admin(), data: { ...EVERY_OPERATION.addFollowUp, title: "  Call  " }, dependencies, via });
      assert.deepEqual(calls, [
        {
          operation: "addFollowUp",
          args: {
            accountId: "acct-1",
            title: "  Call  ",
            reason: "Ask about setup",
            dueAt: "2026-08-25T12:00:00.000Z",
            createdByUid: ADMIN_UID,
            createdVia: via ?? "portal",
            now: NOW,
          },
        },
      ]);
    }
  });

  it("routes completeFollowUp with the trimmed follow-up id", async () => {
    const { calls, dependencies } = store();
    await dispatch({
      auth: admin(),
      data: { operation: "completeFollowUp", accountId: "acct-9", followUpId: " fu-3 " },
      dependencies,
    });
    assert.deepEqual(calls, [{ operation: "completeFollowUp", args: { accountId: "acct-9", followUpId: "fu-3", now: NOW } }]);
  });
});

describe("error translation", () => {
  it("passes a deliberate HttpsError through unchanged, and does not report it", async () => {
    const intended = new HttpsError("not-found", "That customer has no CRM record.");
    const { dependencies } = store(() => intended);
    reportedFailures.length = 0;
    const error = await rejectionOf(() =>
      dispatch({ auth: admin(), data: { operation: "getCustomer", accountId: "acct-1" }, dependencies }),
    );
    assert.equal(error, intended);
    assert.deepEqual(reportedFailures, []);
  });

  it("turns an unexpected throw into a generic internal error, and reports the cause", async () => {
    const thrown = new Error('5 NOT_FOUND: no entity to update: app: "demo" path { crmAccounts }');
    const { dependencies } = store(() => thrown);
    reportedFailures.length = 0;
    const error = await rejectionOf(() => dispatch({ auth: admin(), data: { operation: "today" }, dependencies }));
    assert.equal(error.code, "internal");
    assert.equal(error.message.includes("crmAccounts"), false);
    assert.equal(error.message.includes("NOT_FOUND"), false);
    assert.deepEqual(reportedFailures, [{ operation: "today", error: thrown }]);
  });

  it("leaks nothing from a Firestore-shaped rejection", async () => {
    const firestoreError = Object.assign(new Error("Missing or insufficient permissions."), {
      code: 7,
      details: "projects/demo-project/databases/(default)/documents/crmAccounts/acct-1",
    });
    const { dependencies } = store(() => firestoreError);
    const error = await rejectionOf(() => dispatch({ auth: admin(), data: { operation: "settings" }, dependencies }));
    assert.equal(error.code, "internal");
    for (const fragment of ["demo-project", "acct-1", "permissions"]) {
      assert.equal(error.message.includes(fragment), false, fragment);
    }
    assert.equal(JSON.stringify(error.details ?? null).includes("demo-project"), false);
  });

  it("gives every unexpected failure the same message", async () => {
    const messages = new Set<string>();
    for (const thrown of [new Error("a"), new TypeError("b"), { code: 13 }, "projects/demo-project"]) {
      const { dependencies } = store(() => thrown);
      const error = await rejectionOf(() => dispatch({ auth: admin(), data: { operation: "today" }, dependencies }));
      messages.add(error.message);
    }
    assert.equal(messages.size, 1);
  });
});

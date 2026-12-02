import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  PortalNotFoundError,
  PortalOfflineError,
  PortalRequestError,
} from "@/lib/errors";
import { createFirebasePortalClient } from "@/lib/firebase-client";
import { DEFAULT_CUSTOMER_QUERY } from "@/lib/routes";
import type { PortalClient, SessionView } from "@/lib/types";

const APP_VERSION = "9.9.9";
const BUILT_AT = "2026-08-24T06:00:00.000Z";

const SESSION = {
  signedIn: true,
  uid: "operator-uid",
  email: "you@example.com",
  displayName: "Sam Rivera",
  timeZone: "America/New_York",
} satisfies SessionView;

/** A callable error shaped the way `firebase/functions` shapes one. */
function callableError(code: string, message = "raw provider detail"): Error {
  const error = new Error(message);
  (error as Error & { code: string }).code = `functions/${code}`;
  return error;
}

function authError(code: string): Error {
  const error = new Error("Firebase: raw provider detail (auth/…).");
  (error as Error & { code: string }).code = code;
  return error;
}

/**
 * A promise this test controls the settling of.
 *
 * The point of the mutation test below is the window *before* the callable
 * resolves, so the callable has to be held open deliberately rather than merely
 * being slow.
 */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

type Harness = {
  client: PortalClient;
  calls: unknown[];
  signIn: ReturnType<typeof vi.fn>;
  signOut: ReturnType<typeof vi.fn>;
  reply: (value: unknown) => void;
  fail: (error: unknown) => void;
};

function harness(): Harness {
  const calls: unknown[] = [];
  let next: { kind: "value"; value: unknown } | { kind: "error"; error: unknown } =
    { kind: "value", value: SESSION };

  const signIn = vi.fn(async () => {});
  const signOut = vi.fn(async () => {});

  const client = createFirebasePortalClient({
    signIn,
    signOut,
    appVersion: APP_VERSION,
    builtAt: BUILT_AT,
    callable: async (data: unknown) => {
      calls.push(data);
      if (next.kind === "error") {
        throw next.error;
      }
      return next.value;
    },
  });

  return {
    client,
    calls,
    signIn,
    signOut,
    reply: (value) => {
      next = { kind: "value", value };
    },
    fail: (error) => {
      next = { kind: "error", error };
    },
  };
}

let h: Harness;

beforeEach(() => {
  h = harness();
});

describe("one callable, one operation", () => {
  it("sends exactly one matching operation per method", async () => {
    h.reply(SESSION);
    await h.client.getSession();
    expect(h.calls).toEqual([{ operation: "session" }]);

    h.calls.length = 0;
    h.reply({ asOf: BUILT_AT, needsYou: [], today: [], recent: [] });
    await h.client.getToday();
    expect(h.calls).toEqual([{ operation: "today" }]);

    h.calls.length = 0;
    h.reply({ asOf: BUILT_AT, query: DEFAULT_CUSTOMER_QUERY, customers: [] });
    await h.client.listCustomers(DEFAULT_CUSTOMER_QUERY);
    expect(h.calls).toEqual([
      { operation: "listCustomers", query: DEFAULT_CUSTOMER_QUERY },
    ]);

    h.calls.length = 0;
    h.reply({ asOf: BUILT_AT });
    await h.client.getCustomer("nadia-haddad");
    expect(h.calls).toEqual([
      { operation: "getCustomer", accountId: "nadia-haddad" },
    ]);

    h.calls.length = 0;
    h.reply({ accountId: "a", changedAt: BUILT_AT, changed: true });
    await h.client.createNote({ accountId: "a", body: "Note." });
    expect(h.calls).toEqual([
      { operation: "createNote", accountId: "a", body: "Note." },
    ]);

    h.calls.length = 0;
    h.reply({ accountId: "a", changedAt: BUILT_AT, changed: true, followUpId: "fu-1" });
    await h.client.addFollowUp({
      accountId: "a",
      title: "What",
      reason: "Why",
      dueAt: "2026-08-25T09:00:00.000Z",
    });
    expect(h.calls).toEqual([
      {
        operation: "addFollowUp",
        accountId: "a",
        title: "What",
        reason: "Why",
        dueAt: "2026-08-25T09:00:00.000Z",
      },
    ]);

    h.calls.length = 0;
    h.reply({ accountId: "a", changedAt: BUILT_AT, changed: false });
    await h.client.completeFollowUp("a", "fu-1");
    expect(h.calls).toEqual([
      { operation: "completeFollowUp", accountId: "a", followUpId: "fu-1" },
    ]);

    h.calls.length = 0;
    h.reply({
      asOf: BUILT_AT,
      projectionCount: 4,
      staleProjectionCount: 0,
      latestProjectionAt: null,
    });
    await h.client.getSettings();
    expect(h.calls).toEqual([{ operation: "settings" }]);

    const requestId = "r".repeat(43);

    h.calls.length = 0;
    h.reply({ requestId, clientName: null, returnsTo: "https://claude.ai", returnsToKind: "claude", expiresAt: BUILT_AT });
    await h.client.getConnectionRequest(requestId);
    expect(h.calls).toEqual([{ operation: "describeMcpConnection", requestId }]);

    h.calls.length = 0;
    h.reply({ redirectUrl: "https://claude.ai/api/mcp/auth_callback?code=c" });
    await h.client.approveConnection(requestId);
    expect(h.calls).toEqual([{ operation: "approveMcpConnection", requestId }]);

    h.calls.length = 0;
    h.reply({ redirectUrl: "https://claude.ai/api/mcp/auth_callback?error=access_denied" });
    await h.client.denyConnection(requestId);
    expect(h.calls).toEqual([{ operation: "denyMcpConnection", requestId }]);

    h.calls.length = 0;
    h.reply({ asOf: BUILT_AT, connections: [], truncated: false });
    await h.client.listConnections();
    expect(h.calls).toEqual([{ operation: "listMcpConnections" }]);

    h.calls.length = 0;
    const grantId = "g".repeat(43);
    h.reply({ grantId, changed: true, changedAt: BUILT_AT });
    await h.client.revokeConnection(grantId);
    expect(h.calls).toEqual([{ operation: "revokeMcpConnection", grantId }]);

    h.calls.length = 0;
    h.reply({ asOf: BUILT_AT });
    await h.client.getStatus();
    await h.client.getGrowthHistory();
    await h.client.getRevenueStatus();
    expect(h.calls).toEqual([
      { operation: "status" },
      { operation: "growthHistory" },
      { operation: "revenueStatus" },
    ]);
  });

  it("sends no field the dispatcher would reject as unknown", async () => {
    h.reply({ accountId: "a", changedAt: BUILT_AT, changed: true });
    await h.client.createNote({ accountId: "a", body: "Note." });

    expect(Object.keys(h.calls[0] as object).toSorted()).toEqual([
      "accountId",
      "body",
      "operation",
    ]);

    h.calls.length = 0;
    h.reply({ accountId: "a", changedAt: BUILT_AT, changed: true, followUpId: "fu-1" });
    // Extra properties on the input, as a form's state might carry, stay home.
    await h.client.addFollowUp({
      accountId: "a",
      title: "What",
      reason: "Why",
      dueAt: "2026-08-25T09:00:00.000Z",
      draftId: "local-only",
    } as Parameters<PortalClient["addFollowUp"]>[0]);
    expect(Object.keys(h.calls[0] as object).toSorted()).toEqual([
      "accountId",
      "dueAt",
      "operation",
      "reason",
      "title",
    ]);
  });

  it("implements exactly the kept operations and nothing else", () => {
    const required: (keyof PortalClient)[] = [
      "getSession",
      "signIn",
      "signOut",
      "getToday",
      "listCustomers",
      "getCustomer",
      "createNote",
      "addFollowUp",
      "completeFollowUp",
      "getSettings",
      "getConnectionRequest",
      "approveConnection",
      "denyConnection",
      "listConnections",
      "revokeConnection",
      "getStatus",
      "getGrowthHistory",
      "getRevenueStatus",
    ];

    for (const method of required) {
      expect(typeof h.client[method]).toBe("function");
    }
    expect(Object.keys(h.client).toSorted()).toEqual([...required].toSorted());
  });
});

describe("sign in and out", () => {
  it("completes the Google popup, then reads the server session", async () => {
    h.reply(SESSION);
    const session = await h.client.signIn();

    expect(h.signIn).toHaveBeenCalledTimes(1);
    expect(h.calls).toEqual([{ operation: "session" }]);
    expect(session).toEqual(SESSION);
  });

  it("does not ask the server for a session if the popup fails", async () => {
    h.signIn.mockRejectedValueOnce(authError("auth/popup-closed-by-user"));

    await expect(h.client.signIn()).rejects.toBeInstanceOf(PortalRequestError);
    expect(h.calls).toEqual([]);
  });

  it("clears the Firebase user before sign-out resolves, with no callable", async () => {
    let cleared = false;
    const client = createFirebasePortalClient({
      signIn: async () => {},
      signOut: async () => {
        await Promise.resolve();
        cleared = true;
      },
      callable: async () => {
        throw new Error("sign-out must not call the API");
      },
      appVersion: APP_VERSION,
      builtAt: BUILT_AT,
    });

    await client.signOut();
    expect(cleared).toBe(true);
  });

  /**
   * A definite "nobody is signed in" is an answer, not a failure. The gate
   * shows the Google button only for a *successful* read that says so; a
   * thrown error there would show a Retry screen to someone who simply needs
   * to sign in.
   */
  it("reads an unauthenticated session as signed out", async () => {
    h.fail(callableError("unauthenticated"));

    expect(await h.client.getSession()).toEqual({
      signedIn: false,
      uid: null,
      email: null,
      displayName: null,
      timeZone: null,
    });
  });

  it("reads a denied session as a request failure, not as signed out", async () => {
    h.fail(callableError("permission-denied"));

    await expect(h.client.getSession()).rejects.toBeInstanceOf(
      PortalRequestError,
    );
  });
});

describe("error mapping", () => {
  it.each([
    ["an unavailable service", () => callableError("unavailable")],
    ["a request that timed out", () => callableError("deadline-exceeded")],
    ["a network failure", () => authError("auth/network-request-failed")],
    ["a fetch that never left", () => new TypeError("Failed to fetch")],
  ])("maps %s to offline", async (_label, build) => {
    h.fail(build());
    await expect(h.client.getToday()).rejects.toBeInstanceOf(PortalOfflineError);
  });

  it("maps a missing customer to not found", async () => {
    h.fail(callableError("not-found"));

    await expect(h.client.getCustomer("nobody")).rejects.toBeInstanceOf(
      PortalNotFoundError,
    );
  });

  it.each([
    "permission-denied",
    "unauthenticated",
    "invalid-argument",
    "failed-precondition",
    "internal",
    "resource-exhausted",
    "unheard-of-code",
  ])("maps a %s failure to a request error", async (code) => {
    h.fail(callableError(code));
    await expect(h.client.getToday()).rejects.toBeInstanceOf(PortalRequestError);
  });

  it.each([
    ["accounts", 2000, /more than 2000 customer records/],
    ["follow_ups", 2000, /more than 2000 pending follow-ups.*Complete the ones that are done/],
  ] as const)("says plainly which hard limit (%s) the CRM is past", async (limit, max, pattern) => {
    const error = callableError("failed-precondition", "crmAccounts/raw detail");
    (error as Error & { details: unknown }).details = { limit, max };
    h.fail(error);

    const thrown = await h.client.getToday().then(
      () => null,
      (rejection: unknown) => rejection,
    );
    expect(thrown).toBeInstanceOf(PortalRequestError);
    expect((thrown as Error).message).toMatch(pattern);
    expect((thrown as Error).message).not.toContain("crmAccounts");
  });

  it("ignores limit details it does not know, falling back to the fixed sentence", async () => {
    const error = callableError("failed-precondition");
    (error as Error & { details: unknown }).details = { limit: "toString", max: 5 };
    h.fail(error);
    await expect(h.client.getToday()).rejects.toThrow("The CRM could not complete that request.");
  });

  it.each([
    ["getToday", (client: PortalClient) => client.getToday()],
    ["getCustomer", (client: PortalClient) => client.getCustomer("a")],
    [
      "createNote",
      (client: PortalClient) => client.createNote({ accountId: "a", body: "b" }),
    ],
    ["getSettings", (client: PortalClient) => client.getSettings()],
  ])("never surfaces raw Firebase detail from %s", async (_label, call) => {
    h.fail(
      callableError(
        "internal",
        "FirebaseError: projects/demo-project/databases/(default)/documents/crmAccounts/uid — crmAdmin claim missing\n at foo (bar.js:1:1)",
      ),
    );

    const error = await call(h.client).then(
      () => null,
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    for (const leak of [
      "FirebaseError",
      "demo-project",
      "crmAccounts",
      "crmAdmin",
      "bar.js",
      "projects/",
    ]) {
      expect(message).not.toContain(leak);
    }
  });

  it("does not report a mutation as done before the callable resolves", async () => {
    const callable = deferred<unknown>();

    const client = createFirebasePortalClient({
      signIn: async () => {},
      signOut: async () => {},
      callable: () => callable.promise,
      appVersion: APP_VERSION,
      builtAt: BUILT_AT,
    });

    let settled = false;
    const mutation = client
      .createNote({ accountId: "a", body: "Note." })
      .then((result) => {
        settled = true;
        return result;
      });

    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);

    callable.resolve({ accountId: "a", changedAt: BUILT_AT, changed: true });
    await expect(mutation).resolves.toEqual({
      accountId: "a",
      changedAt: BUILT_AT,
      changed: true,
    });
  });
});

describe("settings", () => {
  it("combines the bundle's own identity with the server's projection status", async () => {
    h.reply({
      asOf: "2026-08-24T07:00:00.000Z",
      projectionCount: 41,
      staleProjectionCount: 2,
      latestProjectionAt: "2026-08-24T06:55:00.000Z",
    });

    expect(await h.client.getSettings()).toEqual({
      asOf: "2026-08-24T07:00:00.000Z",
      appVersion: APP_VERSION,
      builtAt: BUILT_AT,
      projectionCount: 41,
      staleProjectionCount: 2,
      latestProjectionAt: "2026-08-24T06:55:00.000Z",
    });
  });
});

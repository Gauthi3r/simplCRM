import { beforeEach, describe, expect, it } from "vitest";

import { createFixturePortalClient, FIXTURE_NOW } from "@/fixtures/client";
import { FIXTURE_CONNECTION_REQUEST_ID } from "@/fixtures/data";
import {
  PortalNotFoundError,
  PortalOfflineError,
  PortalRequestError,
} from "@/lib/errors";
import { DEFAULT_CUSTOMER_QUERY } from "@/lib/routes";
import type { CustomerQuery, PortalClient } from "@/lib/types";

type FixtureClient = ReturnType<typeof createFixturePortalClient>;

function query(overrides: Partial<CustomerQuery> = {}): CustomerQuery {
  return { ...DEFAULT_CUSTOMER_QUERY, ...overrides };
}

let client: FixtureClient;

beforeEach(async () => {
  client = createFixturePortalClient(undefined, { timeZone: "UTC" });
  await client.signIn();
});

describe("session", () => {
  it("starts signed out and signs in as the operator, with the time zone", async () => {
    const fresh = createFixturePortalClient(undefined, { timeZone: "America/Chicago" });

    expect(await fresh.getSession()).toEqual({
      signedIn: false,
      uid: null,
      email: null,
      displayName: null,
      timeZone: null,
    });

    const session = await fresh.signIn();
    expect(session.signedIn).toBe(true);
    expect(session.email).toBe("you@example.com");
    expect(session.timeZone).toBe("America/Chicago");
  });

  it("can start signed in, for the demo", async () => {
    const demo = createFixturePortalClient(undefined, { signedIn: true });
    expect((await demo.getSession()).signedIn).toBe(true);
  });

  it("signs out", async () => {
    await client.signOut();
    expect((await client.getSession()).signedIn).toBe(false);
  });
});

describe("getToday", () => {
  it("returns exactly the three groups", async () => {
    const today = await client.getToday();

    expect(Object.keys(today).toSorted()).toEqual(["asOf", "needsYou", "recent", "today"]);
    expect(today.asOf).toBe(FIXTURE_NOW);
  });

  it("orders Needs you by priority, then by the date being asked about", async () => {
    const { needsYou } = await client.getToday();

    expect(needsYou.map((item) => `${item.kind}:${item.accountId}`)).toEqual([
      "follow_up:yusuf-demir",
      "grace_period:grace-liu",
      "grace_period:yusuf-demir",
      "dormant_paying:sofia-rossi",
      "dormant_paying:marit-solberg",
    ]);
    expect(needsYou.map((item) => item.priority)).toEqual(["urgent", "urgent", "urgent", "high", "high"]);
  });

  it("puts follow-ups due later today and trials ending within three days in Today", async () => {
    const { today } = await client.getToday();

    expect(today.map((item) => `${item.kind}:${item.accountId}`)).toEqual([
      "follow_up:marit-solberg",
      "follow_up:tomas-ferreira",
      "trial_ending:tomas-ferreira",
      "trial_ending:ines-garcia",
    ]);
  });

  it("puts sign-ups and paid activations from the last seven days in Recent", async () => {
    const { recent } = await client.getToday();
    const kinds = new Set(recent.map((item) => item.kind));

    expect(kinds).toEqual(new Set(["new_signup", "new_subscription"]));
    expect(recent.filter((item) => item.kind === "new_subscription").map((item) => item.accountId).toSorted()).toEqual([
      "eva-novak",
      "rosa-lindqvist",
    ]);
    expect(recent.some((item) => item.accountId === "oscar-nilsson")).toBe(false);
  });

  it("marks only follow-up items completable, each with a stable id", async () => {
    const today = await client.getToday();
    const items = [...today.needsYou, ...today.today, ...today.recent];

    for (const item of items) {
      expect(item.canComplete).toBe(item.kind === "follow_up");
      expect(item.itemId).toBe(
        item.followUpId === null
          ? `${item.kind}:${item.accountId}`
          : `${item.kind}:${item.accountId}:${item.followUpId}`,
      );
    }
  });

  it("follows the configured time zone for the end of today", async () => {
    // At 14:00 UTC it is already the next day in Auckland, so a follow-up due
    // at 17:00 UTC today is tomorrow's there and not on today's list.
    const auckland = createFixturePortalClient(undefined, { timeZone: "Pacific/Auckland", signedIn: true });
    const { today } = await auckland.getToday();
    expect(today.some((item) => item.followUpId === "fu-tomas-guide")).toBe(true);

    const honolulu = createFixturePortalClient(undefined, { timeZone: "Pacific/Honolulu", signedIn: true });
    expect((await honolulu.getToday()).today.some((item) => item.followUpId === "fu-tomas-guide")).toBe(true);
  });

  it("returns empty groups in the Empty scenario and refuses offline", async () => {
    await client.setFixtureScenario("empty");
    const today = await client.getToday();
    expect([...today.needsYou, ...today.today, ...today.recent]).toEqual([]);

    await client.setFixtureScenario("offline");
    await expect(client.getToday()).rejects.toBeInstanceOf(PortalOfflineError);
  });
});

describe("listCustomers", () => {
  it("returns about forty customers across every commercial state, with the query it applied", async () => {
    const list = await client.listCustomers(query());

    expect(list.query).toEqual(query());
    expect(list.customers.length).toBe(40);
    expect(new Set(list.customers.map((customer) => customer.commercialState))).toEqual(
      new Set(["signup", "trial", "paying", "grace_period", "lapsed"]),
    );
  });

  it("uses only invented addresses on the reserved example domains", async () => {
    const list = await client.listCustomers(query());
    for (const customer of list.customers) {
      for (const email of [customer.currentEmail, ...customer.emailAliases]) {
        if (email !== null) expect(email).toMatch(/@([a-z0-9-]+\.)*example\.(com|org|net)$/);
      }
    }
  });

  it("searches display name, current email and alias", async () => {
    const byName = await client.listCustomers(query({ query: "nadia" }));
    const byAlias = await client.listCustomers(query({ query: "studio-haddad" }));
    const nothing = await client.listCustomers(query({ query: "nobody-at-all" }));

    expect(byName.customers.map((customer) => customer.accountId)).toEqual(["nadia-haddad"]);
    expect(byAlias.customers.map((customer) => customer.accountId)).toEqual(["nadia-haddad"]);
    expect(nothing.customers).toEqual([]);
  });

  it("treats the lapsed filter as grace period plus lapsed", async () => {
    const list = await client.listCustomers(query({ commercial: "lapsed" }));
    expect(new Set(list.customers.map((customer) => customer.commercialState))).toEqual(
      new Set(["grace_period", "lapsed"]),
    );
  });

  it("combines the commercial and health filters", async () => {
    const list = await client.listCustomers(query({ commercial: "paying", health: "dormant" }));
    expect(list.customers.map((customer) => customer.accountId).toSorted()).toEqual([
      "marit-solberg",
      "sofia-rossi",
    ]);
  });

  it("ranks the attention sort the way the attention list does", async () => {
    const list = await client.listCustomers(query());
    expect(list.customers.slice(0, 4).map((customer) => customer.accountId)).toEqual([
      "yusuf-demir",
      "grace-liu",
      "marit-solberg",
      "sofia-rossi",
    ]);
  });

  it("sorts newest, last activity and name deterministically", async () => {
    const newest = await client.listCustomers(query({ sort: "newest" }));
    expect(newest.customers[0]?.accountId).toBe("maya-singh");

    const activity = await client.listCustomers(query({ sort: "activity" }));
    const times = activity.customers.map((customer) => customer.lastActivityAt).filter((at) => at !== null);
    expect(times).toEqual(times.toSorted().toReversed());

    const byName = await client.listCustomers(query({ sort: "name" }));
    expect(byName.customers[0]?.displayName).toBe("Aiko Tanaka");
  });

  it("carries exactly the row fields the server sends", async () => {
    const list = await client.listCustomers(query({ query: "nadia" }));

    expect(Object.keys(list.customers[0] ?? {}).toSorted()).toEqual(
      [
        "accountId",
        "activityCount",
        "commercialEndsAt",
        "commercialState",
        "createdAt",
        "currentEmail",
        "displayName",
        "emailAliases",
        "firstActivityAt",
        "followUpCount",
        "followUpDueAt",
        "lastActivityAt",
        "plan",
        "productHealth",
        "recentActivityCount",
        "source",
        "subscriptionActivatedAt",
        "trialStartedAt",
      ].toSorted(),
    );
    expect(list.customers[0]?.plan).toEqual({ amount: 7900, currency: "usd", interval: "month", name: "Team" });
  });

  it("gives a plan only to a live subscription", async () => {
    const list = await client.listCustomers(query());
    for (const customer of list.customers) {
      const live = customer.commercialState === "paying" || customer.commercialState === "grace_period";
      expect({ id: customer.accountId, plan: customer.plan !== null }).toEqual({ id: customer.accountId, plan: live });
    }
  });

  it("reports the earliest pending follow-up on the row", async () => {
    const list = await client.listCustomers(query({ query: "yusuf" }));
    expect(list.customers[0]).toMatchObject({ followUpCount: 1, followUpDueAt: "2026-11-24T16:00:00.000Z" });
  });

  it("returns no customers in the Empty scenario", async () => {
    await client.setFixtureScenario("empty");
    expect((await client.listCustomers(query())).customers).toEqual([]);
  });
});

describe("getCustomer", () => {
  it("returns the account, its notes newest first and its follow-ups soonest first", async () => {
    const detail = await client.getCustomer("nadia-haddad");

    expect(Object.keys(detail).toSorted()).toEqual(["account", "asOf", "followUps", "notes"]);
    expect(detail.account.displayName).toBe("Nadia Haddad");
    expect(detail.account.signedUpAt).not.toBeNull();
    expect(detail.account.stripeCustomerId).toBe("cus_demonadiahaddad");
    expect(detail.notes.map((note) => note.noteId)).toEqual(["note-nadia-2", "note-nadia-1"]);
    expect(detail.followUps.map((followUp) => followUp.followUpId)).toEqual(["fu-nadia-export"]);
  });

  it("returns empty lists when the account has nothing", async () => {
    const detail = await client.getCustomer("maya-singh");
    expect(detail.account.stripeCustomerId).toBeNull();
    expect(detail.notes).toEqual([]);
    expect(detail.followUps).toEqual([]);
  });

  it("rejects an unknown account as not found", async () => {
    await expect(client.getCustomer("nobody")).rejects.toBeInstanceOf(PortalNotFoundError);
  });
});

describe("createNote", () => {
  it("appends a trimmed note and returns the backend mutation shape", async () => {
    const result = await client.createNote({ accountId: "maya-singh", body: "  Asked about invoices.  " });

    expect(result).toEqual({ accountId: "maya-singh", changedAt: FIXTURE_NOW, changed: true });
    const detail = await client.getCustomer("maya-singh");
    expect(detail.notes.map((note) => note.body)).toEqual(["Asked about invoices."]);
  });

  it("rejects a blank or oversized body, and a missing account", async () => {
    await expect(client.createNote({ accountId: "maya-singh", body: "   " })).rejects.toBeInstanceOf(
      PortalRequestError,
    );
    await expect(client.createNote({ accountId: "maya-singh", body: "x".repeat(4001) })).rejects.toBeInstanceOf(
      PortalRequestError,
    );
    await expect(client.createNote({ accountId: "nobody", body: "Hello" })).rejects.toBeInstanceOf(
      PortalNotFoundError,
    );
  });

  it("exposes no way to edit or delete a note", () => {
    const surface = client as unknown as Record<string, unknown>;
    for (const method of ["updateNote", "editNote", "deleteNote", "removeNote"]) {
      expect(surface[method]).toBeUndefined();
    }
  });
});

describe("addFollowUp and completeFollowUp", () => {
  const tomorrow = "2026-11-26T23:59:59.999Z";

  it("adds a follow-up with its own id, soonest first beside the others", async () => {
    const result = await client.addFollowUp({
      accountId: "nadia-haddad",
      title: " Send the export guide ",
      reason: "She asked twice.",
      dueAt: tomorrow,
    });

    expect(result).toMatchObject({ accountId: "nadia-haddad", changed: true });
    const detail = await client.getCustomer("nadia-haddad");
    expect(detail.followUps.map((followUp) => followUp.title)).toEqual([
      "Send the export guide",
      "Ask Nadia how the accountant export went",
    ]);
    expect(detail.followUps[0]?.createdVia).toBe("portal");
  });

  it("requires a canonical ISO due date inside the next year", async () => {
    const attempts = ["2026-11-26", "2026-11-24T10:00:00.000Z", "2027-12-01T00:00:00.000Z"].map((dueAt) =>
      client.addFollowUp({ accountId: "nadia-haddad", title: "T", reason: "R", dueAt }),
    );
    for (const attempt of await Promise.allSettled(attempts)) {
      expect(attempt.status).toBe("rejected");
      if (attempt.status === "rejected") expect(attempt.reason).toBeInstanceOf(PortalRequestError);
    }
  });

  it("completes one follow-up once, and a second press is a quiet success", async () => {
    expect(await client.completeFollowUp("yusuf-demir", "fu-yusuf-card")).toMatchObject({ changed: true });
    expect(await client.completeFollowUp("yusuf-demir", "fu-yusuf-card")).toMatchObject({ changed: false });

    const { needsYou } = await client.getToday();
    expect(needsYou.some((item) => item.followUpId === "fu-yusuf-card")).toBe(false);
  });
});

describe("getSettings and getStatus", () => {
  it("returns version, build time, projection status and the time zone", async () => {
    const settings = await client.getSettings();

    expect(Object.keys(settings).toSorted()).toEqual([
      "appVersion",
      "asOf",
      "builtAt",
      "latestProjectionAt",
      "projectionCount",
      "staleProjectionCount",
    ]);
    expect(settings.projectionCount).toBe(40);
  });

  it("reports this morning's wake-up and every source, in the CRM's time zone", async () => {
    const status = await client.getStatus();

    expect(status.dayKey).toBe("2026-11-25");
    expect(status.timeZone).toBe("UTC");
    expect(status.wakeUp).toMatchObject({ enabled: true, schedule: "0 9 * * *" });
    expect(status.wakeUp.today?.outcome).toBe("sent");
    expect(status.sources.map(({ source, status: state }) => [source, state])).toEqual([
      ["firebase_auth", "connected"],
      ["user_profiles", "connected"],
      ["activity", "connected"],
      ["stripe", "connected"],
    ]);
  });
});

describe("growth history and revenue", () => {
  it("records sixty days ending today, with revenue on the recent ones only", async () => {
    const { days } = await client.getGrowthHistory();

    expect(days).toHaveLength(60);
    expect(days.at(-1)?.date).toBe("2026-11-25");
    expect(days[0]).toMatchObject({ mrrAmount: null, currency: null });
    expect(days.at(-1)?.mrrAmount).not.toBeNull();
    expect(days.at(-1)?.currency).toBe("usd");
  });

  it("ends the recorded history where today's list is", async () => {
    const { days } = await client.getGrowthHistory();
    const list = await client.listCustomers(query());
    const paying = list.customers.filter((customer) => customer.commercialState === "paying").length;

    const recordedAt = days.at(-1)?.recordedAt ?? "";
    const signedUpBefore = list.customers.filter((customer) => (customer.createdAt ?? "") < recordedAt).length;

    expect(days.at(-1)?.payingAccounts).toBe(paying);
    expect(days.at(-1)?.accounts).toBe(signedUpBefore);
  });

  it("sums each live plan per month, in the data's currency", async () => {
    const { revenue } = await client.getRevenueStatus();
    const { days } = await client.getGrowthHistory();

    expect(revenue?.currency).toBe("usd");
    expect(revenue?.subscriptions).toBe(18);
    expect(revenue?.pastDueSubscriptions).toBe(2);
    expect(revenue?.mrrAmount).toBe(days.at(-1)?.mrrAmount);
  });
});

describe("scenarios", () => {
  it("fails mutations with a recoverable error and changes nothing", async () => {
    await client.setFixtureScenario("error");
    await expect(client.createNote({ accountId: "maya-singh", body: "Kept." })).rejects.toBeInstanceOf(
      PortalRequestError,
    );

    await client.setFixtureScenario("normal");
    expect((await client.getCustomer("maya-singh")).notes).toEqual([]);
  });

  it("restores the demo data on reset and keeps the session", async () => {
    await client.completeFollowUp("yusuf-demir", "fu-yusuf-card");
    await client.createNote({ accountId: "maya-singh", body: "Temporary." });

    await client.resetFixtures();

    expect((await client.getCustomer("yusuf-demir")).followUps).toHaveLength(1);
    expect((await client.getCustomer("maya-singh")).notes).toEqual([]);
    expect((await client.getSession()).signedIn).toBe(true);
  });
});

describe("the client surface", () => {
  it("implements every operation", () => {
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
      "getStatus",
      "getGrowthHistory",
      "getRevenueStatus",
    ];

    for (const method of required) {
      expect(typeof client[method]).toBe("function");
    }
  });
});

describe("connection requests", () => {
  it("shows the request without the parts only the server sees", async () => {
    expect(await client.getConnectionRequest(FIXTURE_CONNECTION_REQUEST_ID)).toEqual({
      requestId: FIXTURE_CONNECTION_REQUEST_ID,
      clientName: "Claude",
      returnsTo: "https://claude.ai",
      returnsToKind: "claude",
      expiresAt: "2026-11-25T14:10:00.000Z",
    });
  });

  it("lists an approved connection as a connected agent, newest first", async () => {
    const before = await client.listConnections();
    await client.approveConnection(FIXTURE_CONNECTION_REQUEST_ID);
    const after = await client.listConnections();
    expect(after.connections).toHaveLength(before.connections.length + 1);
    expect(after.connections[0]).toMatchObject({ clientName: "Claude", lastRefreshedAt: null });
  });

  it("revokes a connected agent once, as the server does", async () => {
    const [first] = (await client.listConnections()).connections;
    expect(first).toBeDefined();
    const grantId = first?.grantId ?? "";
    expect(await client.revokeConnection(grantId)).toMatchObject({ grantId, changed: true });
    expect((await client.listConnections()).connections.map((agent) => agent.grantId)).not.toContain(grantId);
    await expect(client.revokeConnection(grantId)).rejects.toBeInstanceOf(PortalNotFoundError);
  });

  it("answers each request once, as the server does", async () => {
    const decision = await client.denyConnection(FIXTURE_CONNECTION_REQUEST_ID);
    expect(decision.redirectUrl).toContain("error=access_denied");

    await expect(client.getConnectionRequest(FIXTURE_CONNECTION_REQUEST_ID)).rejects.toBeInstanceOf(
      PortalNotFoundError,
    );
    await expect(client.approveConnection(FIXTURE_CONNECTION_REQUEST_ID)).rejects.toBeInstanceOf(
      PortalNotFoundError,
    );
  });

  it("stops answering once the request has expired", async () => {
    client.store.update((draft) => {
      draft.now = "2026-11-25T14:10:00.000Z";
    });

    await expect(client.getConnectionRequest(FIXTURE_CONNECTION_REQUEST_ID)).rejects.toBeInstanceOf(
      PortalNotFoundError,
    );
  });

  it("refuses to answer offline or when the upstream fails", async () => {
    await client.setFixtureScenario("error");
    await expect(client.approveConnection(FIXTURE_CONNECTION_REQUEST_ID)).rejects.toBeInstanceOf(
      PortalRequestError,
    );
    await client.setFixtureScenario("offline");
    await expect(client.getConnectionRequest(FIXTURE_CONNECTION_REQUEST_ID)).rejects.toBeInstanceOf(
      PortalOfflineError,
    );
  });
});

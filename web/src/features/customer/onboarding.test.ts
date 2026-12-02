import { describe, expect, it } from "vitest";

import { deriveOnboardingTrail } from "@/features/customer/onboarding";
import { createFixturePortalClient } from "@/fixtures/client";

async function trailFor(accountId: string) {
  const client = createFixturePortalClient(undefined, { timeZone: "UTC" });
  await client.signIn();
  const detail = await client.getCustomer(accountId);
  return { trail: deriveOnboardingTrail(detail), detail };
}

function shape(trail: ReturnType<typeof deriveOnboardingTrail>) {
  return trail.steps.map((step) => [step.key, step.state]);
}

describe("deriveOnboardingTrail", () => {
  it("marks a signup who never used the product as stalled there", async () => {
    const { trail } = await trailFor("maya-singh");

    expect(trail.stalledAt).toBe("used");
    expect(shape(trail)).toEqual([
      ["signed_up", "done"],
      ["used", "next"],
      ["trial", "later"],
      ["paying", "later"],
    ]);
    expect(trail.steps.find((step) => step.key === "used")?.detail).toBe("No activity recorded yet");
  });

  it("marks an active trial as stalled only at paying", async () => {
    const { trail } = await trailFor("tomas-ferreira");

    expect(trail.stalledAt).toBe("paying");
    expect(trail.steps.find((step) => step.key === "trial")?.detail).toMatch(/ends in 2 days/);
  });

  it("reports a complete trail with the activation date", async () => {
    const { trail } = await trailFor("nadia-haddad");

    expect(trail.stalledAt).toBeNull();
    expect(trail.steps.every((step) => step.state === "done")).toBe(true);
    expect(trail.steps.find((step) => step.key === "paying")?.detail).toMatch(/^Since /);
  });

  it("says a lapsed customer paid before", async () => {
    const { trail } = await trailFor("victor-dubois");

    expect(trail.stalledAt).toBeNull();
    expect(trail.steps.find((step) => step.key === "paying")?.detail).toBe("Paid before, lapsed now");
  });

  it("leaves the activity step out when activity is not tracked", async () => {
    const { detail } = await trailFor("nadia-haddad");
    const trail = deriveOnboardingTrail({
      ...detail,
      account: { ...detail.account, productHealth: null },
    });

    expect(trail.steps.map((step) => step.key)).toEqual(["signed_up", "trial", "paying"]);
  });
});

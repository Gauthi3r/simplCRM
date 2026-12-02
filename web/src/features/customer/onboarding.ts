/**
 * The onboarding trail: where an account has got to, and where it stopped.
 *
 * `never_active` on a pill says a customer has done nothing in the product.
 * It does not say what came before or after. This module lays the account's
 * milestones out in order from evidence already in the detail view, so
 * nothing is fetched and nothing is stored.
 *
 * Every step is derived from proof the thing happened (an activity time is
 * non-null, a trial start or a paid activation is recorded), never from a flag
 * somebody set: a flag can be wrong about the past, a timestamp of the event
 * cannot have been written before it happened.
 *
 * When activity is not tracked (no activity source configured, so health is
 * null) the activity step is left out rather than shown as a permanent gap.
 *
 * Nothing here says a step is late or overdue. The trail shows what has and has
 * not happened; the operator decides what that means.
 *
 * Pure: `asOf` arrives on the view and no clock is read.
 */

import { formatAbsolute, formatRelative } from "@/lib/format";
import type { CustomerDetailView } from "@/lib/types";

export type OnboardingStepKey = "signed_up" | "used" | "trial" | "paying";

export type OnboardingStepState = "done" | "next" | "later";

export type OnboardingStep = {
  key: OnboardingStepKey;
  label: string;
  /** `next` is the first step not yet done: where the account has stalled. */
  state: OnboardingStepState;
  /** When the step happened, if the data records it. Null otherwise. */
  at: string | null;
  /** One line of evidence, or what is missing. */
  detail: string;
};

export type OnboardingTrail = {
  steps: OnboardingStep[];
  /** The step the account is stuck at, or null when every step is done. */
  stalledAt: OnboardingStepKey | null;
};

type TrailInput = Pick<CustomerDetailView, "account" | "asOf">;

/** A step's facts before its position in the sequence is known. */
type StepFacts = Omit<OnboardingStep, "state"> & { done: boolean };

function payingDetail(account: TrailInput["account"]): string {
  switch (account.commercialState) {
    case "lapsed":
      return "Paid before, lapsed now";
    case "grace_period":
      return "Paying, with a payment outstanding";
    case "paying":
      return account.subscriptionActivatedAt === null
        ? "Start date not recorded"
        : `Since ${formatAbsolute(account.subscriptionActivatedAt)}`;
    default:
      return account.subscriptionActivatedAt === null
        ? "Not paying yet"
        : `First paid ${formatAbsolute(account.subscriptionActivatedAt)}`;
  }
}

function trialDetail(account: TrailInput["account"], asOf: string): string {
  if (account.trialStartedAt === null) return "No trial started";
  const started = formatAbsolute(account.trialStartedAt);
  if (account.trialEndsAt === null) return `Started ${started}`;
  return Date.parse(account.trialEndsAt) > Date.parse(asOf)
    ? `Started ${started}, ends ${formatRelative(account.trialEndsAt, asOf)}`
    : `Started ${started}, ended ${formatAbsolute(account.trialEndsAt)}`;
}

export function deriveOnboardingTrail(input: TrailInput): OnboardingTrail {
  const { account, asOf } = input;
  const hasPaid =
    account.subscriptionActivatedAt !== null ||
    account.commercialState === "paying" ||
    account.commercialState === "grace_period" ||
    account.commercialState === "lapsed";
  const activityTracked = account.productHealth !== null;

  const facts: StepFacts[] = [
    {
      key: "signed_up",
      label: "Signed up",
      at: account.signedUpAt,
      detail: account.signedUpAt === null ? "Date not recorded" : formatAbsolute(account.signedUpAt),
      done: true,
    },
  ];
  if (activityTracked) {
    facts.push({
      key: "used",
      label: "Used the product",
      at: account.firstActivityAt,
      detail:
        account.firstActivityAt === null
          ? "No activity recorded yet"
          : `First ${formatAbsolute(account.firstActivityAt)}, last ${formatRelative(account.lastActivityAt, asOf)}`,
      done: account.firstActivityAt !== null,
    });
  }
  facts.push(
    {
      key: "trial",
      label: "Started a trial",
      at: account.trialStartedAt,
      detail: trialDetail(account, asOf),
      // A customer who paid without a trial has still moved past this step.
      done: account.trialStartedAt !== null || hasPaid,
    },
    {
      key: "paying",
      label: "Started paying",
      at: account.subscriptionActivatedAt,
      detail: payingDetail(account),
      done: hasPaid,
    },
  );

  let stalledAt: OnboardingStepKey | null = null;
  const steps: OnboardingStep[] = [];

  for (const { key, label, at, detail, done } of facts) {
    let state: OnboardingStepState;
    if (done) {
      state = "done";
    } else if (stalledAt === null) {
      stalledAt = key;
      state = "next";
    } else {
      state = "later";
    }
    steps.push({ key, label, at, detail, state });
  }

  return { steps, stalledAt };
}

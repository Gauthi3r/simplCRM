/**
 * The onboarding trail as a vertical stepper, on the page.
 *
 * Every step is a row: a marker, the step's name, and one line of evidence.
 * Three marker states, and the eye reads them without the words: an ink disc
 * with a check for a step that happened, an amber ring with a dot for the step
 * the account is at, an empty hairline ring for everything after it. Amber is
 * the app's "worth a look", and it is a dot inside a ring, not a filled
 * panel.
 *
 * The words are still there for anyone not reading the markers: each row opens
 * with a visually hidden "Done", "Next" or "Not yet", and the current step
 * carries `aria-current="step"`. The evidence line prints a date only where
 * the data has one (`onboarding.ts`).
 *
 * Vertical at every width. A horizontal stepper reads well at a desk and
 * collapses into abbreviations on a 390px phone.
 */

import { RiCheckLine } from "@remixicon/react";

import type {
  OnboardingStep,
  OnboardingStepState,
  OnboardingTrail as OnboardingTrailModel,
} from "@/features/customer/onboarding";
import { DetailSection } from "@/features/customer/parts";
import { cx } from "@/utils/cx";

const STATE_WORD: Record<OnboardingStepState, string> = {
  done: "Done",
  next: "Next",
  later: "Not yet",
};

function Marker({ state }: { state: OnboardingStepState }) {
  if (state === "done") {
    return (
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-full bg-ink text-on-ink"
      >
        <RiCheckLine className="size-3.5" />
      </span>
    );
  }

  if (state === "next") {
    return (
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-full border border-warning-dot bg-warning-tint"
      >
        <span className="size-1.5 rounded-full bg-warning-dot" />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="size-5 shrink-0 rounded-full border border-hairline bg-background-primary-default"
    />
  );
}

function StepRow({ step, last }: { step: OnboardingStep; last: boolean }) {
  return (
    <li
      aria-current={step.state === "next" ? "step" : undefined}
      className={cx("relative flex gap-3", last ? "" : "pb-4")}
    >
      {/* The rail joins this marker to the next one. It stops at the last. */}
      {last ? null : (
        <span
          aria-hidden="true"
          className="absolute top-5 left-[calc(0.625rem-0.5px)] h-[calc(100%-1.25rem)] w-px bg-hairline"
        />
      )}

      <Marker state={step.state} />

      <div className="flex min-w-0 flex-1 flex-col">
        <p
          className={cx(
            "text-body-medium",
            step.state === "later" ? "text-text-secondary" : "text-text-primary",
          )}
        >
          <span className="sr-only">{STATE_WORD[step.state]}: </span>
          {step.label}
        </p>
        <p className="text-body-regular text-pretty text-text-secondary">{step.detail}</p>
      </div>
    </li>
  );
}

export function OnboardingTrail({ trail }: { trail: OnboardingTrailModel }) {
  return (
    <DetailSection label="Onboarding" title="Onboarding">
      <ol className="flex flex-col pt-1">
        {trail.steps.map((step, index) => (
          <StepRow key={step.key} step={step} last={index === trail.steps.length - 1} />
        ))}
      </ol>
    </DetailSection>
  );
}

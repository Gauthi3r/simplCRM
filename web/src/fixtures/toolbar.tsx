/**
 * Demo-only controls.
 *
 * Rendered only when the fixture controls are actually installed, so no
 * production build can present it — the control object is the flag, not a
 * separate boolean that could disagree with it.
 *
 * Switching a scenario invalidates every portal key rather than reaching into
 * component state, which is the same path a real data change takes.
 *
 * With it comes a small floating notice for visitors of the hosted demo: the
 * data is invented, and the code is on GitHub. Dismissing it lasts until a
 * reload, like everything else in the demo.
 */

import { RiFlaskLine, RiGithubLine } from "@remixicon/react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "wouter";

import { Button } from "@/components/base/buttons/button";
import { CloseButton } from "@/components/base/buttons/close-button";
import { LinkButton } from "@/components/base/buttons/link-button";
import { FormSheet } from "@/components/kit/form-sheet";
import { HairlineList, ListRow } from "@/components/page";
import { useFixtureControls } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import { routes } from "@/lib/routes";
import type { FixtureControls, FixtureScenario } from "@/lib/types";
import { cx } from "@/utils/cx";

const SCENARIOS: { value: FixtureScenario; label: string; hint: string }[] = [
  { value: "normal", label: "Normal", hint: "The full demo data." },
  { value: "offline", label: "Offline", hint: "Reads fail; no records shown." },
  {
    value: "error",
    label: "Error",
    hint: "Mutations fail and keep your input.",
  },
  { value: "empty", label: "Empty", hint: "No work and no customers." },
];

/**
 * The sheet itself, taking the controls as a required prop.
 *
 * Split from the gate below so the controls are non-null by type rather than by
 * a narrowing that TypeScript cannot carry into these callbacks.
 */
function ToolbarSheet({ controls }: { controls: FixtureControls }) {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<FixtureScenario>("normal");

  async function apply(scenario: FixtureScenario) {
    await controls.setFixtureScenario(scenario);
    setActive(scenario);
    await queryClient.invalidateQueries({ queryKey: portalKeys.all });
    setOpen(false);

    if (scenario === "offline") {
      navigate(routes.offline);
    }
  }

  async function reset() {
    await controls.resetFixtures();
    setActive("normal");
    // Invalidate only. Removing a query first would strand the mounted observer
    // on a destroyed entry, and the screen would keep rendering the data the
    // reset just threw away. Nothing needs purging: the operator stays signed
    // in and the replacement data is about to arrive.
    await queryClient.invalidateQueries({ queryKey: portalKeys.all });
    setOpen(false);
    navigate(routes.home);
  }

  return (
    <>
      <Button
        variant="secondary"
        aria-label="Demo"
        leadingIcon={RiFlaskLine}
        onClick={() => setOpen(true)}
        className="max-md:h-11"
      >
        Demo
      </Button>

      <FormSheet
        isOpen={open}
        onOpenChange={setOpen}
        title="Demo Controls"
        footer={
          <Button variant="secondary" onClick={() => void reset()}>
            Reset Demo Data
          </Button>
        }
      >
        <HairlineList aria-label="Scenarios">
          {SCENARIOS.map((scenario) => (
            <ListRow
              key={scenario.value}
              title={scenario.label}
              subtitle={scenario.hint}
              meta={active === scenario.value ? "Current" : ""}
              onPress={() => void apply(scenario.value)}
            />
          ))}
        </HairlineList>
      </FormSheet>
    </>
  );
}

const REPOSITORY_URL = "https://github.com/Gauthi3r/simplCRM";

/**
 * Each screen mounts its own shell, so the dismissal lives at module level
 * rather than in component state, which would forget it on every navigation.
 */
let noticeDismissed = false;

function DemoNotice() {
  const [dismissed, setDismissed] = useState(noticeDismissed);
  if (dismissed) return null;

  return (
    <div
      data-demo-notice
      role="note"
      aria-label="About this demo"
      className={cx(
        "fixed z-40 flex h-10 items-center gap-2 rounded-full border border-hairline bg-background-primary-default pr-1.5 pl-4",
        "text-body-regular text-text-secondary shadow-sm",
        // Floats above the phone nav, where toasts sit too, and in the
        // bottom-left corner from 768px, clear of the centred nav pill.
        "max-md:left-1/2 max-md:-translate-x-1/2 max-md:bottom-[calc(env(safe-area-inset-bottom)+5.25rem)]",
        "md:bottom-6 md:left-6",
      )}
    >
      <span className="whitespace-nowrap">
        Sample data<span className="max-md:hidden">, nothing here is real</span>
      </span>
      <LinkButton
        variant="secondary"
        size="small"
        href={REPOSITORY_URL}
        target="_blank"
        rel="noreferrer"
        leadingIcon={RiGithubLine}
        className="text-text-primary"
      >
        GitHub
      </LinkButton>
      <CloseButton
        size="sm"
        aria-label="Dismiss demo notice"
        onClick={() => {
          noticeDismissed = true;
          setDismissed(true);
        }}
      />
    </div>
  );
}

export function FixtureToolbar() {
  const controls = useFixtureControls();

  return controls ? (
    <>
      <DemoNotice />
      <ToolbarSheet controls={controls} />
    </>
  ) : null;
}

/**
 * Demo-only controls.
 *
 * Rendered only when the fixture controls are actually installed, so no
 * production build can present it — the control object is the flag, not a
 * separate boolean that could disagree with it.
 *
 * Switching a scenario invalidates every portal key rather than reaching into
 * component state, which is the same path a real data change takes.
 */

import { RiFlaskLine } from "@remixicon/react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "wouter";

import { Button } from "@/components/base/buttons/button";
import { FormSheet } from "@/components/kit/form-sheet";
import { HairlineList, ListRow } from "@/components/page";
import { useFixtureControls } from "@/lib/portal-client";
import { portalKeys } from "@/lib/query-client";
import { routes } from "@/lib/routes";
import type { FixtureControls, FixtureScenario } from "@/lib/types";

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

export function FixtureToolbar() {
  const controls = useFixtureControls();

  return controls ? <ToolbarSheet controls={controls} /> : null;
}

/**
 * Test harness.
 *
 * Every render gets a fresh fixture client, a fresh QueryClient and an
 * in-memory location, so no test can pass because another one left state
 * behind. Nothing here mocks the client: the tests exercise the same
 * promise-based contract the browser does.
 */

import { QueryClient } from "@tanstack/react-query";
import { render, type RenderResult } from "@testing-library/react";
import { memoryLocation } from "wouter/memory-location";

import { App } from "@/app";
import { createFixturePortalClient } from "@/fixtures/client";
import { FixtureToolbar } from "@/fixtures/toolbar";
import { createQueryClient } from "@/lib/query-client";
import { setViewportWidth } from "@/test/setup";
import type { FixtureControls, PortalClient } from "@/lib/types";

export type PortalHarness = RenderResult & {
  client: PortalClient;
  queryClient: QueryClient;
  navigate: (to: string) => void;
  history: string[];
};

/**
 * The review controls, when the client under test happens to carry them.
 *
 * Tests that wrap a fixture client (`{ ...base, getToday: … }`) keep them,
 * because they are own enumerable properties. A client that does not have them
 * gets no toolbar, which is exactly what production looks like.
 */
function fixtureControlsOf(client: PortalClient): FixtureControls | null {
  const candidate = client as Partial<FixtureControls>;

  return typeof candidate.resetFixtures === "function" &&
    typeof candidate.setFixtureScenario === "function"
    ? (candidate as FixtureControls)
    : null;
}

export function renderPortal(
  options: {
    path?: string;
    client?: PortalClient;
    queryClient?: QueryClient;
    fixtureMode?: boolean;
    width?: number;
  } = {},
): PortalHarness {
  if (options.width !== undefined) {
    setViewportWidth(options.width);
  }

  const client = options.client ?? createFixturePortalClient();
  const queryClient = options.queryClient ?? createQueryClient();
  const memory = memoryLocation({
    path: options.path ?? "/home",
    record: true,
  });

  const fixtureControls =
    options.fixtureMode === false ? null : fixtureControlsOf(client);

  const result = render(
    <App
      client={client}
      queryClient={queryClient}
      fixtureControls={fixtureControls}
      fixtureToolbar={fixtureControls ? <FixtureToolbar /> : null}
      locationHook={memory.hook}
      searchHook={memory.searchHook}
    />,
  );

  return {
    ...result,
    client,
    queryClient,
    navigate: memory.navigate,
    history: memory.history,
  };
}

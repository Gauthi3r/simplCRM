/**
 * In-memory fixture state.
 *
 * Deliberately memory-only: no localStorage, sessionStorage, IndexedDB or
 * cookie. A full reload is therefore always a clean slate, which is what makes
 * "Reload restores the demo data" true rather than aspirational, and it is the
 * same promise the production app makes about customer data.
 */

import {
  createFixtureCatalog,
  FIXTURE_NOW,
  type FixtureAccount,
  type FixtureConnection,
  type FixtureProjectionStatus,
} from "@/fixtures/data";
import type {
  ConnectionSummary,
  DailyStatsDay,
  FixtureScenario,
  FollowUpView,
  NoteView,
  WakeUpStatusView,
} from "@/lib/types";

export type FixtureState = {
  now: string;
  signedIn: boolean;
  scenario: FixtureScenario;
  accounts: FixtureAccount[];
  notes: NoteView[];
  followUps: FollowUpView[];
  projection: FixtureProjectionStatus;
  connections: FixtureConnection[];
  agents: ConnectionSummary[];
  dailyStats: DailyStatsDay[];
  wakeUp: WakeUpStatusView | null;
  /** Monotonic, so a generated id is unique and reproducible. */
  nextId: number;
};

export interface FixtureStore {
  getSnapshot(): FixtureState;
  update(mutator: (draft: FixtureState) => void): void;
  reset(): void;
  subscribe(listener: () => void): () => void;
}

function canonicalState(): FixtureState {
  const catalog = createFixtureCatalog();

  return {
    now: FIXTURE_NOW,
    signedIn: false,
    scenario: "normal",
    ...catalog,
    nextId: 0,
  };
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}

export function createFixtureStore(): FixtureStore {
  let state = canonicalState();
  const listeners = new Set<() => void>();

  function publish(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    getSnapshot() {
      return state;
    },

    update(mutator) {
      // Mutate a copy, then swap it in, so a reader holding the previous
      // snapshot never observes a half-applied change.
      const draft = clone(state);
      mutator(draft);
      state = draft;
      publish();
    },

    reset() {
      state = canonicalState();
      publish();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

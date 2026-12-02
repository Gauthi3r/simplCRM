/**
 * The account states as pills, for the customer list and the customer screen.
 *
 * Every pill carries its own words; the tone is a second signal, never the
 * only one. Tones follow the brand rule: green only for paying
 * or healthy, amber for something worth a look, red for money at risk or a
 * failure, and everything else is a plain fact in grey or outline.
 */

import { EventPill, type PillTone } from "@/components/page";
import type { CommercialState, ProductHealth } from "@/lib/types";

type Pill = { label: string; tone: PillTone };

const COMMERCIAL: Record<CommercialState, Pill> = {
  signup: { label: "Signup", tone: "outline" },
  trial: { label: "Trial", tone: "neutral" },
  paying: { label: "Paying", tone: "positive" },
  grace_period: { label: "Grace Period", tone: "warning" },
  lapsed: { label: "Lapsed", tone: "danger" },
};

const HEALTH: Record<ProductHealth, Pill> = {
  never_active: { label: "Never Active", tone: "warning" },
  active: { label: "Active", tone: "positive" },
  quiet: { label: "Quiet", tone: "warning" },
  dormant: { label: "Dormant", tone: "danger" },
};

function StatePill({ pill }: { pill: Pill }) {
  return <EventPill tone={pill.tone}>{pill.label}</EventPill>;
}

export function CommercialPill({ state }: { state: CommercialState }) {
  return <StatePill pill={COMMERCIAL[state]} />;
}

export function HealthPill({ health }: { health: ProductHealth | null }) {
  return (
    <StatePill
      pill={health ? HEALTH[health] : { label: "Health Not Tracked", tone: "outline" }}
    />
  );
}

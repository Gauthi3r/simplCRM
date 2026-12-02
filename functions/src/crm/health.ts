/**
 * Pure product-health derivation.
 *
 * Nothing in this file reads or writes Firestore, reads a clock, logs, or
 * touches the network. `now` is always an argument, which is what makes the
 * day boundaries testable at all, and the boundaries are the whole point of
 * the module: an off-by-one day moves a customer on or off the operator's
 * attention list without anything appearing to break.
 */

import type { CrmHealthConfig, CrmProductHealth } from "./types";

const DAY_MS = 86_400_000;

export function deriveProductHealth(args: {
  lastActivityAt: Date | null;
  now: Date;
  config: CrmHealthConfig;
}): CrmProductHealth {
  const { lastActivityAt, now, config } = args;

  // Validated before the null check so a malformed configuration is caught on
  // every account rather than only on the ones that have done something.
  if (config.activeThroughDays < 0) {
    throw new Error(
      `activeThroughDays must not be negative, received ${config.activeThroughDays}`,
    );
  }
  if (config.quietThroughDays < config.activeThroughDays) {
    throw new Error(
      `quietThroughDays (${config.quietThroughDays}) must not be less than ` +
        `activeThroughDays (${config.activeThroughDays})`,
    );
  }

  if (lastActivityAt === null) {
    return "never_active";
  }

  // Clamped, so a write stamped slightly ahead of this process's clock counts
  // as activity now instead of wrapping round into a healthier-than-possible
  // state.
  const elapsedMs = Math.max(0, now.getTime() - lastActivityAt.getTime());

  if (elapsedMs <= config.activeThroughDays * DAY_MS) {
    return "active";
  }
  // Quiet's upper bound is exclusive at the start of the day after
  // quietThroughDays, so with the default configuration quiet continues until
  // the start of day 14 and dormant begins at exactly 14 days.
  if (elapsedMs < (config.quietThroughDays + 1) * DAY_MS) {
    return "quiet";
  }
  return "dormant";
}

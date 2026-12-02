/**
 * The portal's error contract.
 *
 * Screens have to branch on *why* a read failed: a dead link is a different
 * screen from a rebuild in progress, and neither is the offline screen. This
 * module owns those three shapes so no feature component has to reach into the
 * fixture client to name them. The Firebase client will throw the same three.
 *
 * `PortalNotFoundError` deliberately does not extend `PortalRequestError`.
 * They were one class once, and an `instanceof PortalRequestError` check then
 * matched both, which is how a customer whose projection was briefly
 * unavailable got told the account did not exist.
 */

/** Base type, so a caller can recognise a portal failure without listing all three. */
export abstract class PortalError extends Error {
  abstract readonly code: "offline" | "not_found" | "request";

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** No connection. Never render customer data behind this. */
export class PortalOfflineError extends PortalError {
  readonly code = "offline" as const;

  constructor(message = "The CRM cannot reach customer records right now.") {
    super(message);
  }
}

/** The record does not exist. Retrying the same request cannot help. */
export class PortalNotFoundError extends PortalError {
  readonly code = "not_found" as const;

  constructor(message = "That record could not be found.") {
    super(message);
  }
}

/** The server refused this request, or could not serve it yet. Retryable. */
export class PortalRequestError extends PortalError {
  readonly code = "request" as const;
}

export function isOfflineError(error: unknown): error is PortalOfflineError {
  return error instanceof PortalOfflineError;
}

export function isNotFoundError(error: unknown): error is PortalNotFoundError {
  return error instanceof PortalNotFoundError;
}

/** Text safe to show a person, falling back rather than printing `[object Object]`. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

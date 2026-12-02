/**
 * The production `PortalClient`, over one callable.
 *
 * Every read and every write is one `crmPortalApi` invocation carrying an
 * `operation` discriminator: the same single entry point the backend
 * dispatcher exposes, so the authorisation gate, the request validation and the
 * error translation each exist once on each side. The request and response
 * shapes are the ones in `./types`, which mirror the backend's contract.
 *
 * The Firebase SDK does not appear in this file. It arrives as three functions
 * (`signIn`, `signOut`, `callable`) plus the two build constants, which is what
 * lets the whole client be tested without a project, a network, or a popup,
 * and what keeps the mapping below the only place that knows what a Firebase
 * error looks like. `./firebase` supplies the real ones.
 *
 * Two rules about failures:
 *
 * - **Nothing raw reaches a screen.** A `FunctionsError` carries the message the
 *   server chose *and* often a Firestore document path, a project id or a stack;
 *   an auth error carries an internal code. Every one of them is replaced with
 *   one of three fixed portal errors and a fixed sentence. Only the *code* is
 *   read.
 * - **A denied session is not a signed-out session.** `unauthenticated` means
 *   nobody is signed in, which is an answer and routes to the Google button.
 *   `permission-denied` means someone is signed in and is not allowed, which is
 *   a failure and must not show a sign-in button that would loop them straight
 *   back to the same denial.
 */

import {
  PortalNotFoundError,
  PortalOfflineError,
  PortalRequestError,
} from "@/lib/errors";
import type {
  AddFollowUpInput,
  ConnectionDecision,
  ConnectionRequest,
  ConnectionsView,
  CreateNoteInput,
  CustomerDetailView,
  CustomerListView,
  CustomerQuery,
  FollowUpMutationResult,
  GrowthHistoryView,
  MutationResult,
  PortalClient,
  PortalSession,
  ProjectionStatusView,
  RevenueStatusView,
  RevokeConnectionResult,
  SessionView,
  SignedOutSession,
  SettingsView,
  StatusView,
  TodayView,
} from "@/lib/types";

/**
 * What this client needs from Firebase, and nothing more.
 *
 * `callable` takes the request object and resolves the response data; the
 * `{ data }` envelope `httpsCallable` returns is unwrapped by the adapter, so
 * nothing here knows that envelope exists.
 */
export type FirebasePortalPorts = {
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  callable(request: unknown): Promise<unknown>;
  /** The bundle's own identity. The server cannot know which build this is. */
  appVersion: string;
  builtAt: string;
};

const SIGNED_OUT: SignedOutSession = {
  signedIn: false,
  uid: null,
  email: null,
  displayName: null,
  timeZone: null,
};

const ACCESS_DENIED = "This account does not have access to the CRM.";
const REQUEST_FAILED = "The CRM could not complete that request.";

/**
 * The hard limits the server refuses past (`crmLimitError` in the functions'
 * `store.ts`), recognised by the structured `details` it sends rather than by
 * its message. Each sentence is fixed here, like every other.
 */
const LIMIT_MESSAGES: Record<string, (max: number) => string> = {
  accounts: (max) =>
    `This CRM has more than ${max} customer records, the most it can show at once. Nothing is shown, because a partial list would hide customers. Single customers still open from their own link.`,
  follow_ups: (max) =>
    `There are more than ${max} pending follow-ups, the most the CRM can read at once. Nothing is shown, because a partial list would hide some. Complete the ones that are done to bring the total under the limit.`,
  notes: (max) => `This customer has more than ${max} notes, the most the CRM can show at once.`,
};

/** The limit sentence for a `failed-precondition` that carries limit details, or null. */
function limitMessage(error: unknown): string | null {
  const details = (error as { details?: unknown }).details;
  if (typeof details !== "object" || details === null) {
    return null;
  }
  const { limit, max } = details as { limit?: unknown; max?: unknown };
  if (typeof limit !== "string" || typeof max !== "number" || !Number.isInteger(max) || max <= 0) {
    return null;
  }
  const message = Object.hasOwn(LIMIT_MESSAGES, limit) ? LIMIT_MESSAGES[limit] : undefined;
  return message === undefined ? null : message(max);
}

/**
 * Codes that mean "the network, or the service behind it, is not there".
 *
 * `deadline-exceeded` is included because from a phone on a bad connection it is
 * indistinguishable from being offline, and the offline screen is the honest
 * answer: it says there is nothing to show rather than showing a stale record.
 */
const OFFLINE_CODES = new Set([
  "unavailable",
  "deadline-exceeded",
  "auth/network-request-failed",
  "auth/timeout",
]);

/** The bare code, with `functions/` stripped. Auth codes keep their prefix. */
function codeOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }

  const code = (error as { code?: unknown }).code;
  if (typeof code !== "string" || code === "") {
    return null;
  }

  return code.startsWith("functions/") ? code.slice("functions/".length) : code;
}

/**
 * A fetch that never reached anywhere.
 *
 * The browser rejects with a plain `TypeError` and no code at all, so there is
 * nothing to switch on. Treating an uncoded transport failure as offline is
 * right far more often than treating it as a server error.
 */
function isTransportFailure(error: unknown): boolean {
  return error instanceof TypeError;
}

function toPortalError(error: unknown): Error {
  const code = codeOf(error);

  if (code !== null && OFFLINE_CODES.has(code)) {
    return new PortalOfflineError();
  }
  if (code === null && isTransportFailure(error)) {
    return new PortalOfflineError();
  }
  if (code === "not-found") {
    return new PortalNotFoundError();
  }
  if (code === "permission-denied" || code === "unauthenticated") {
    return new PortalRequestError(ACCESS_DENIED);
  }
  if (code === "failed-precondition") {
    const limit = limitMessage(error);
    if (limit !== null) {
      return new PortalRequestError(limit);
    }
  }

  return new PortalRequestError(REQUEST_FAILED);
}

export function createFirebasePortalClient(
  ports: FirebasePortalPorts,
): PortalClient {
  /**
   * One call, one translation.
   *
   * Every method goes through here, so there is no path on which a raw Firebase
   * rejection can reach a screen, and a method cannot accidentally make two
   * calls, because this is the only thing that makes one.
   */
  async function call<T>(request: unknown): Promise<T> {
    try {
      return (await ports.callable(request)) as T;
    } catch (error) {
      throw toPortalError(error);
    }
  }

  /**
   * The session read, which is the one operation with a fourth outcome.
   *
   * `unauthenticated` has to be caught before `call` translates it, because
   * translation is where `unauthenticated` and `permission-denied` deliberately
   * become the same neutral error, and this is the only place the difference
   * still matters.
   */
  async function readSession(): Promise<PortalSession> {
    try {
      return (await ports.callable({ operation: "session" })) as SessionView;
    } catch (error) {
      if (codeOf(error) === "unauthenticated") {
        return SIGNED_OUT;
      }
      throw toPortalError(error);
    }
  }

  return {
    getSession(): Promise<PortalSession> {
      return readSession();
    },

    async signIn(): Promise<PortalSession> {
      // The popup first, then the server's own answer about who that is. The
      // Google credential proves an identity; only `crmPortalApi` decides
      // whether it is the one account allowed in, so the session is never
      // assembled from the popup result.
      try {
        await ports.signIn();
      } catch (error) {
        throw toPortalError(error);
      }

      // Straight to the server's answer, not `readSession`: someone who has
      // just completed the popup is signed in, so an `unauthenticated` reply
      // here is a real failure rather than "nobody is signed in".
      return call<SessionView>({ operation: "session" });
    },

    async signOut(): Promise<void> {
      // Awaited, so the Firebase user is gone before the caller clears its
      // cache and navigates. Resolving early would leave a signed-in user
      // behind a signed-out screen, and the next read would succeed.
      try {
        await ports.signOut();
      } catch (error) {
        throw toPortalError(error);
      }
    },

    getToday(): Promise<TodayView> {
      return call<TodayView>({ operation: "today" });
    },


    listCustomers(query: CustomerQuery): Promise<CustomerListView> {
      return call<CustomerListView>({ operation: "listCustomers", query });
    },

    getCustomer(accountId: string): Promise<CustomerDetailView> {
      return call<CustomerDetailView>({ operation: "getCustomer", accountId });
    },

    createNote(input: CreateNoteInput): Promise<MutationResult> {
      // Spelled out field by field rather than spread: the dispatcher rejects
      // an unknown key outright, so a field added to the input type must be a
      // deliberate change here too.
      return call<MutationResult>({
        operation: "createNote",
        accountId: input.accountId,
        body: input.body,
      });
    },

    addFollowUp(input: AddFollowUpInput): Promise<FollowUpMutationResult> {
      return call<FollowUpMutationResult>({
        operation: "addFollowUp",
        accountId: input.accountId,
        title: input.title,
        reason: input.reason,
        dueAt: input.dueAt,
      });
    },

    completeFollowUp(accountId: string, followUpId: string): Promise<MutationResult> {
      return call<MutationResult>({ operation: "completeFollowUp", accountId, followUpId });
    },


    async getSettings(): Promise<SettingsView> {
      const status = await call<ProjectionStatusView>({ operation: "settings" });

      // Field by field, so nothing the server adds later rides along unseen.
      return {
        asOf: status.asOf,
        appVersion: ports.appVersion,
        builtAt: ports.builtAt,
        projectionCount: status.projectionCount,
        staleProjectionCount: status.staleProjectionCount,
        latestProjectionAt: status.latestProjectionAt,
      };
    },

    getConnectionRequest(requestId: string): Promise<ConnectionRequest> {
      return call<ConnectionRequest>({ operation: "describeMcpConnection", requestId });
    },

    approveConnection(requestId: string): Promise<ConnectionDecision> {
      return call<ConnectionDecision>({ operation: "approveMcpConnection", requestId });
    },

    denyConnection(requestId: string): Promise<ConnectionDecision> {
      return call<ConnectionDecision>({ operation: "denyMcpConnection", requestId });
    },

    listConnections(): Promise<ConnectionsView> {
      return call<ConnectionsView>({ operation: "listMcpConnections" });
    },

    revokeConnection(grantId: string): Promise<RevokeConnectionResult> {
      return call<RevokeConnectionResult>({ operation: "revokeMcpConnection", grantId });
    },

    getStatus(): Promise<StatusView> {
      return call<StatusView>({ operation: "status" });
    },

    getGrowthHistory(): Promise<GrowthHistoryView> {
      return call<GrowthHistoryView>({ operation: "growthHistory" });
    },

    getRevenueStatus(): Promise<RevenueStatusView> {
      return call<RevenueStatusView>({ operation: "revenueStatus" });
    },
  };
}

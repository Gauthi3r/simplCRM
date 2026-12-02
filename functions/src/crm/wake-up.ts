/**
 * The morning wake-up: today's attention list, posted to a webhook the
 * builder configures (their agent's trigger URL), so the agent starts work
 * without anyone opening a chat.
 *
 * `crmWakeUp` in `../index` is the deployment shell; everything it decides
 * lives here, with every dependency injected, so the rules are tested in
 * plain node:
 *
 * - **Ids and reasons only.** The body carries account ids and attention
 *   kinds, never a name, an address or note text. The agent reads the rest
 *   over MCP (`crm_today`, `crm_get_customer`), behind the operator gate.
 * - **Once a day.** A run claims `crmWakeUps/{date}` in a transaction before
 *   it posts, so a second delivery of the same schedule, or an overlapping
 *   run, sends nothing.
 * - **Retried only when it provably never left.** A webhook that timed out,
 *   broke mid-way or answered 5xx may already have started the agent, and a
 *   second call would start a second run. Only a name that did not resolve
 *   or a refused connection is retried, once.
 * - **https only**, and the optional key travels only in the
 *   `Authorization: Bearer` header.
 *
 * Nothing here logs the URL, the key, a response body or an account id. The
 * URL is a secret too: many trigger URLs carry their own token.
 */

import { setTimeout as delay } from "node:timers/promises";

import { getFirestore, Timestamp } from "firebase-admin/firestore";

import type { CrmAttentionItem, CrmAttentionKind, CrmTodayView, CrmWakeUpOutcome } from "./api-types";

/** The most items one call carries. The list is ordered, so these are the most pressing. */
export const WAKE_UP_ITEM_LIMIT = 50;
/** One retry, this long after a call that never left the server. */
export const WAKE_UP_RETRY_DELAY_MS = 2_000;
/** Each attempt's bound: two of them and the pause fit well inside the function's 120 seconds. */
export const WAKE_UP_REQUEST_TIMEOUT_MS = 15_000;
/**
 * A run that claimed the day and then died leaves its claim behind. Past
 * this age the claim is a dead run's and can be taken over.
 */
export const WAKE_UP_STALE_CLAIM_MS = 5 * 60_000;
const MAX_ATTEMPTS = 2;

/** Failures that mean the request never left the server, so a retry cannot start a second run. */
const NOT_SENT_CODES: ReadonlySet<string> = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"]);
/** A code worth recording: a bare identifier, never a message that could carry the address. */
const PLAIN_CODE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export const CRM_WAKE_UPS_COLLECTION = "crmWakeUps";

export type CrmWakeUpPayload = {
  event: "crm_today";
  /** The local date the list was built for, `YYYY-MM-DD`. */
  date: string;
  /** The whole list, including any items beyond the ones sent. */
  counts: {
    needsYou: number;
    today: number;
    byReason: Partial<Record<CrmAttentionKind, number>>;
  };
  items: Array<{ accountId: string; reason: CrmAttentionKind }>;
};

export type CrmWakeUpRecord = {
  at: Date;
  outcome: CrmWakeUpOutcome;
  /** Items in the body that was posted, or zero. */
  items: number;
  /** Items on today's whole list. */
  total: number;
  /** The last HTTP status the webhook answered with, or null when none came back. */
  status: number | null;
  /** When no status came back, the failure's bare code (`ECONNREFUSED`, `TimeoutError`), else null. */
  code: string | null;
  attempts: number;
};

export type CrmWakeUpDependencies = {
  webhookUrl: string;
  /** Optional: sent as `Authorization: Bearer <key>` when not blank. */
  webhookKey: string;
  today(now: Date): Promise<CrmTodayView>;
  /** Takes the day for this run; false when a call for it already went out or is going out. */
  claimDay(date: string, now: Date): Promise<boolean>;
  recordOutcome(date: string, record: CrmWakeUpRecord): Promise<void>;
  post(request: { url: string; headers: Record<string, string>; body: string }): Promise<{ status: number }>;
  sleep(ms: number): Promise<void>;
  log(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown>): void;
};

/**
 * Whether a run may take the day, given what the day's record already says.
 * Anything but a successful call or a live claim may be run again by hand,
 * `unknown` included: the operator checks the agent first.
 */
export function mayClaimWakeUpDay(existing: { outcome: unknown; at: Date | null } | null, now: Date): boolean {
  if (existing === null) {
    return true;
  }
  if (existing.outcome === "sent") {
    return false;
  }
  if (existing.outcome === "sending") {
    return existing.at !== null && now.getTime() - existing.at.getTime() > WAKE_UP_STALE_CLAIM_MS;
  }
  return true;
}

/**
 * The items worth waking an agent for: everything that needs the operator
 * and everything due today, in the list's own order. Recent sign-ups and
 * first payments are news, not work, so they stay off.
 */
function actionable(view: CrmTodayView): CrmAttentionItem[] {
  return [...view.needsYou, ...view.today];
}

/** The body the webhook receives: ids and reasons, nothing a person wrote or is called. */
export function buildWakeUpPayload(view: CrmTodayView, date: string): CrmWakeUpPayload {
  const items = actionable(view);
  const byReason: Partial<Record<CrmAttentionKind, number>> = {};
  for (const item of items) {
    byReason[item.kind] = (byReason[item.kind] ?? 0) + 1;
  }
  return {
    event: "crm_today",
    date,
    counts: { needsYou: view.needsYou.length, today: view.today.length, byReason },
    items: items.slice(0, WAKE_UP_ITEM_LIMIT).map((item) => ({ accountId: item.accountId, reason: item.kind })),
  };
}

/**
 * What a failed attempt's error says: its code, and whether the request
 * provably never left the server, the only case worth a retry.
 *
 * Node's fetch throws a `TypeError` whose `cause` carries the socket's code,
 * and a `DOMException` named `TimeoutError` when `AbortSignal.timeout` fires.
 * Anything unrecognised is "may have gone out", never "safe to repeat".
 */
export function classifyWakeUpFailure(error: unknown): { code: string; retry: boolean } {
  const name = fieldOf(error, "name");
  if (name === "TimeoutError" || name === "AbortError") {
    return { code: name, retry: false };
  }
  const causeCode = fieldOf(fieldOf(error, "cause"), "code");
  const code = typeof causeCode === "string" ? causeCode : fieldOf(error, "code");
  if (typeof code !== "string" || !PLAIN_CODE.test(code)) {
    return { code: "unknown_error", retry: false };
  }
  return { code, retry: NOT_SENT_CODES.has(code) };
}

function fieldOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

/** https only: the key travels in a header, and a mistyped http:// address would send it in clear. */
export function isWakeUpConfigured(url: string): boolean {
  return url.trim().toLowerCase().startsWith("https://");
}

export async function runCrmWakeUp(args: {
  now: Date;
  date: string;
  dependencies: CrmWakeUpDependencies;
}): Promise<CrmWakeUpRecord | null> {
  const { now, date, dependencies } = args;
  const finish = async (level: "info" | "warn" | "error", record: CrmWakeUpRecord): Promise<CrmWakeUpRecord> => {
    await dependencies.recordOutcome(date, record);
    // Counts, the outcome, the HTTP status and the error code. Never the URL,
    // the key, a body, an error message or an account.
    dependencies.log(level, "crm.wake_up", {
      outcome: record.outcome,
      items: record.items,
      total: record.total,
      status: record.status,
      code: record.code,
      attempts: record.attempts,
    });
    return record;
  };
  const record = (
    outcome: CrmWakeUpOutcome,
    fields: Partial<Omit<CrmWakeUpRecord, "at" | "outcome">> = {},
  ): CrmWakeUpRecord => ({
    at: now,
    outcome,
    items: 0,
    total: 0,
    status: null,
    code: null,
    attempts: 0,
    ...fields,
  });

  if (!isWakeUpConfigured(dependencies.webhookUrl)) {
    return finish("warn", record("not_configured"));
  }

  if (!(await dependencies.claimDay(date, now))) {
    // A second delivery of the same schedule, or a hand re-run after a call
    // that went out. The agent already has today's list.
    dependencies.log("info", "crm.wake_up", { outcome: "already_sent" });
    return null;
  }

  let view: CrmTodayView;
  try {
    view = await dependencies.today(now);
  } catch (error) {
    await finish("error", record("list_failed"));
    throw error;
  }

  const total = actionable(view).length;
  if (total === 0) {
    return finish("info", record("empty"));
  }

  const payload = buildWakeUpPayload(view, date);
  const key = dependencies.webhookKey.trim();
  const request = {
    url: dependencies.webhookUrl.trim(),
    headers: {
      "content-type": "application/json",
      ...(key === "" ? {} : { authorization: `Bearer ${key}` }),
    },
    body: JSON.stringify(payload),
  };

  let attempts = 0;
  for (;;) {
    if (attempts > 0) {
      await dependencies.sleep(WAKE_UP_RETRY_DELAY_MS);
    }
    attempts += 1;
    const counts = { items: payload.items.length, total, attempts };
    let failure: { code: string; retry: boolean };
    try {
      const { status } = await dependencies.post(request);
      if (status >= 200 && status < 300) {
        return finish("info", record("sent", { ...counts, status }));
      }
      // Any other answer is final. A 4xx is a wrong address or key, which a
      // second try would only repeat; a 5xx may come from an agent platform
      // that has already started the run.
      return finish("error", record("failed", { ...counts, status }));
    } catch (error) {
      // Classified by its code alone: the message can carry the address.
      failure = classifyWakeUpFailure(error);
    }
    if (!failure.retry) {
      return finish("warn", record("unknown", { ...counts, code: failure.code }));
    }
    if (attempts >= MAX_ATTEMPTS) {
      return finish("error", record("failed", { ...counts, code: failure.code }));
    }
  }
}

// ---------- production adapters ----------

export function createProductionCrmWakeUpDependencies(args: {
  webhookUrl: string;
  webhookKey: string;
  today(now: Date): Promise<CrmTodayView>;
  log: CrmWakeUpDependencies["log"];
}): CrmWakeUpDependencies {
  const recordRef = (date: string) => getFirestore().collection(CRM_WAKE_UPS_COLLECTION).doc(date);

  return {
    webhookUrl: args.webhookUrl,
    webhookKey: args.webhookKey,
    today: args.today,
    log: args.log,

    async claimDay(date, now) {
      const ref = recordRef(date);
      return getFirestore().runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        const data = snapshot.exists ? (snapshot.data() ?? {}) : null;
        const existing =
          data === null ? null : { outcome: data.outcome, at: data.at instanceof Timestamp ? data.at.toDate() : null };
        if (!mayClaimWakeUpDay(existing, now)) {
          return false;
        }
        transaction.set(ref, {
          at: Timestamp.fromDate(now),
          outcome: "sending",
          items: 0,
          total: 0,
          status: null,
          code: null,
          attempts: 0,
        });
        return true;
      });
    },

    async recordOutcome(date, record) {
      await recordRef(date).set({ ...record, at: Timestamp.fromDate(record.at) });
    },

    async post(request) {
      const response = await fetch(request.url, {
        method: "POST",
        headers: request.headers,
        body: request.body,
        // A redirect is recorded as a failure with its 3xx status rather than
        // followed: following would turn the call into a GET or re-post the
        // list to another host.
        redirect: "manual",
        signal: AbortSignal.timeout(WAKE_UP_REQUEST_TIMEOUT_MS),
      });
      // Drained so the connection is released, and never read or logged.
      await response.arrayBuffer().catch(() => undefined);
      return { status: response.status };
    },

    sleep: async (ms) => {
      await delay(ms);
    },
  };
}

/**
 * Notes, follow-ups, and account erasure.
 *
 * Validation and write ordering live in the injected store below. The
 * production adapters at the bottom are deliberately thin, and resolve
 * Firestore only inside method bodies, so importing this module never needs a
 * Firebase app.
 *
 * Notes and follow-ups are both appended with a generated id, several per
 * account, so creating one can never overwrite another and completing one
 * names which. Notes are append-only: nothing edits or deletes one except
 * erasing the whole account. A follow-up is finished by deleting it.
 */

import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { CRM_ACCOUNTS_COLLECTION } from "./accounts";
import type { CrmFollowUpMutationResult, CrmMutationResult } from "./api-types";
import { CRM_BILLING_COLLECTION } from "./billing";
import { CRM_FOLLOW_UPS_COLLECTION, CRM_NOTES_COLLECTION } from "./store";

export const CRM_NOTE_LIMIT = 500;
export const CRM_FOLLOW_UP_LIMIT = 50;
const FOLLOW_UP_HORIZON_MS = 365 * 86_400_000;
const ERASURE_BATCH_SIZE = 400;

export type CrmNoteDocument = {
  accountId: string;
  body: string;
  createdAt: Timestamp;
  createdByUid: string;
};

export type CrmFollowUpDocument = {
  accountId: string;
  title: string;
  reason: string;
  dueAt: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  createdByUid: string;
  createdVia: "portal" | "agent";
};

export type CrmMutationDependencies = {
  accountExists(accountId: string): Promise<boolean>;
  countNotes(accountId: string, limit: number): Promise<number>;
  createNote(data: CrmNoteDocument): Promise<void>;
  countFollowUps(accountId: string, limit: number): Promise<number>;
  createFollowUp(data: CrmFollowUpDocument): Promise<string>;
  getFollowUp(followUpId: string): Promise<{ id: string; data: unknown } | null>;
  deleteFollowUp(followUpId: string): Promise<void>;
};

export type CrmMutationStore = {
  createNote(args: { accountId: string; body: unknown; createdByUid: string; now: Date }): Promise<CrmMutationResult>;
  addFollowUp(args: {
    accountId: string;
    title: unknown;
    reason: unknown;
    dueAt: unknown;
    createdByUid: string;
    createdVia: "portal" | "agent";
    now: Date;
  }): Promise<CrmFollowUpMutationResult>;
  completeFollowUp(args: { accountId: string; followUpId: string; now: Date }): Promise<CrmMutationResult>;
};

export type CrmErasureDependencies = {
  listNoteDocumentPaths(accountId: string): Promise<string[]>;
  listFollowUpDocumentPaths(accountId: string): Promise<string[]>;
  commitDeleteBatch(documentPaths: readonly string[]): Promise<void>;
};

function invalid(message: string): HttpsError {
  return new HttpsError("invalid-argument", message);
}

export function parseText(value: unknown, field: string, maximum: number): string {
  if (typeof value !== "string") {
    throw invalid(`${field} must be a string.`);
  }
  const trimmed = value.trim();
  const length = Array.from(trimmed).length;
  if (length === 0) {
    throw invalid(`${field} must not be blank.`);
  }
  if (length > maximum) {
    throw invalid(`${field} must be ${maximum} characters or fewer.`);
  }
  return trimmed;
}

/**
 * A canonical ISO instant between now and a year ahead. Canonical, so the
 * stored instant is exactly the one the caller wrote and no parser leniency
 * (`2026-02-30`, a local time) can move it.
 */
export function parseDueAt(value: unknown, now: Date): Date {
  if (typeof value !== "string") {
    throw invalid("dueAt must be a canonical ISO timestamp.");
  }
  const dueAt = new Date(value);
  if (!Number.isFinite(dueAt.getTime()) || dueAt.toISOString() !== value) {
    throw invalid("dueAt must be a canonical ISO timestamp.");
  }
  const nowMs = now.getTime();
  if (dueAt.getTime() < nowMs || dueAt.getTime() > nowMs + FOLLOW_UP_HORIZON_MS) {
    throw invalid("dueAt must be between now and 365 days from now.");
  }
  return dueAt;
}

async function requireAccount(dependencies: CrmMutationDependencies, accountId: string): Promise<void> {
  if (!(await dependencies.accountExists(accountId))) {
    throw new HttpsError("not-found", "That customer has no CRM record.");
  }
}

function result(accountId: string, now: Date, changed: boolean): CrmMutationResult {
  return { accountId, changedAt: now.toISOString(), changed };
}

/**
 * A stored follow-up must belong to the account the caller named. Its id is
 * a random string, so a mismatch is a bug or a hand-built request, and either
 * way the answer is "no such follow-up for this customer".
 */
function belongsTo(existing: unknown, accountId: string): boolean {
  return (
    typeof existing === "object" &&
    existing !== null &&
    (existing as Record<string, unknown>).accountId === accountId
  );
}

export function createCrmMutationStore(dependencies: CrmMutationDependencies): CrmMutationStore {
  return {
    async createNote({ accountId, body: rawBody, createdByUid, now }) {
      const body = parseText(rawBody, "body", 4000);
      await requireAccount(dependencies, accountId);
      if ((await dependencies.countNotes(accountId, CRM_NOTE_LIMIT)) >= CRM_NOTE_LIMIT) {
        throw new HttpsError("failed-precondition", "This customer already has the maximum number of notes.");
      }
      await dependencies.createNote({ accountId, body, createdAt: Timestamp.fromDate(now), createdByUid });
      return result(accountId, now, true);
    },

    async addFollowUp({ accountId, title: rawTitle, reason: rawReason, dueAt: rawDueAt, createdByUid, createdVia, now }) {
      const title = parseText(rawTitle, "title", 160);
      const reason = parseText(rawReason, "reason", 1000);
      const dueAt = parseDueAt(rawDueAt, now);
      await requireAccount(dependencies, accountId);
      if ((await dependencies.countFollowUps(accountId, CRM_FOLLOW_UP_LIMIT)) >= CRM_FOLLOW_UP_LIMIT) {
        throw new HttpsError(
          "failed-precondition",
          "This customer already has the maximum number of pending follow-ups.",
        );
      }
      const timestamp = Timestamp.fromDate(now);
      const followUpId = await dependencies.createFollowUp({
        accountId,
        title,
        reason,
        dueAt: Timestamp.fromDate(dueAt),
        createdAt: timestamp,
        updatedAt: timestamp,
        createdByUid,
        createdVia,
      });
      return { ...result(accountId, now, true), followUpId };
    },

    async completeFollowUp({ accountId, followUpId, now }) {
      await requireAccount(dependencies, accountId);
      const existing = await dependencies.getFollowUp(followUpId);
      if (existing === null || !belongsTo(existing.data, accountId)) {
        // Already gone is the same end state, so a second press is not an error.
        return result(accountId, now, false);
      }
      await dependencies.deleteFollowUp(followUpId);
      return result(accountId, now, true);
    },
  };
}

/**
 * Delete everything the CRM holds about one user: the projection, the
 * Stripe copy, every note and every follow-up. Batched, so an account with
 * hundreds of notes still fits Firestore's write limits.
 */
export async function eraseCrmAccountWithDependencies(
  uid: string,
  dependencies: CrmErasureDependencies,
): Promise<void> {
  const targets = [
    `${CRM_ACCOUNTS_COLLECTION}/${uid}`,
    `${CRM_BILLING_COLLECTION}/${uid}`,
    ...[...(await dependencies.listNoteDocumentPaths(uid))].sort(),
    ...[...(await dependencies.listFollowUpDocumentPaths(uid))].sort(),
  ];
  for (let start = 0; start < targets.length; start += ERASURE_BATCH_SIZE) {
    await dependencies.commitDeleteBatch(targets.slice(start, start + ERASURE_BATCH_SIZE));
  }
}

// ---------- production adapters ----------

function db(): Firestore {
  return getFirestore();
}

async function countWhereAccount(collection: string, accountId: string, limit: number): Promise<number> {
  return (await db().collection(collection).where("accountId", "==", accountId).limit(limit).get()).size;
}

async function listPathsWhereAccount(collection: string, accountId: string): Promise<string[]> {
  const snapshot = await db().collection(collection).where("accountId", "==", accountId).select().get();
  return snapshot.docs.map((document) => document.ref.path);
}

export function createProductionCrmMutationStore(): CrmMutationStore {
  return createCrmMutationStore({
    async accountExists(accountId) {
      return (await db().collection(CRM_ACCOUNTS_COLLECTION).doc(accountId).get()).exists;
    },
    countNotes: (accountId, limit) => countWhereAccount(CRM_NOTES_COLLECTION, accountId, limit),
    async createNote(data) {
      await db().collection(CRM_NOTES_COLLECTION).doc().create(data);
    },
    countFollowUps: (accountId, limit) => countWhereAccount(CRM_FOLLOW_UPS_COLLECTION, accountId, limit),
    async createFollowUp(data) {
      const reference = db().collection(CRM_FOLLOW_UPS_COLLECTION).doc();
      await reference.create(data);
      return reference.id;
    },
    async getFollowUp(followUpId) {
      const snapshot = await db().collection(CRM_FOLLOW_UPS_COLLECTION).doc(followUpId).get();
      return snapshot.exists ? { id: snapshot.id, data: snapshot.data() ?? {} } : null;
    },
    async deleteFollowUp(followUpId) {
      await db().collection(CRM_FOLLOW_UPS_COLLECTION).doc(followUpId).delete();
    },
  });
}

/**
 * Erase one user's CRM data. SimplCRM calls this itself when a Firebase Auth
 * user is deleted (`crmOnUserDeleted` in `../index`). Call it from your own
 * delete-account flow too if that flow deletes a user's data before, or
 * instead of, deleting their Auth user. It is idempotent: erasing an account
 * with nothing left is a no-op.
 *
 * Erase after the Auth user is gone where you can: a projection refresh that
 * runs while the Auth user still exists can write the record back, and the
 * next daily rebuild is then what removes it.
 */
export async function eraseCrmAccount(uid: string): Promise<void> {
  await eraseCrmAccountWithDependencies(uid, {
    listNoteDocumentPaths: (accountId) => listPathsWhereAccount(CRM_NOTES_COLLECTION, accountId),
    listFollowUpDocumentPaths: (accountId) => listPathsWhereAccount(CRM_FOLLOW_UPS_COLLECTION, accountId),
    async commitDeleteBatch(documentPaths) {
      const batch = db().batch();
      for (const documentPath of documentPaths) {
        batch.delete(db().doc(documentPath));
      }
      await batch.commit();
    },
  });
}

/**
 * Rebuild of every CRM account projection.
 *
 * The triggers in `../index` keep the projection current, which is enough
 * right up until it is not: a deploy that changes the projection shape, a
 * trigger that failed its retries, or an activity counted twice by a retried
 * trigger all leave a read model that is quietly out of date. Health and
 * commercial state are also functions of the clock, and without a rebuild
 * they would only change when a trigger touched the account. So
 * `crmDailyRefresh` runs this every morning, and
 * `scripts/rebuild-projections.mjs` runs it by hand.
 *
 * Discovery unions two sources. Auth uids cover every account that should
 * have a projection; the ids of stored `crmAccounts` and `crmBilling`
 * documents cover the ones that should not. An id found only in the second
 * is a record or a Stripe copy whose user has gone, and refreshing it is what
 * deletes it: the projector already removes both for a user Auth does not
 * know, and the record of an operator, so there is no second deletion path
 * to keep in step. `deletedStale` counts those ids.
 *
 * Work runs in sequential batches of ten, so a rebuild of a few thousand
 * accounts finishes in minutes without opening thousands of concurrent
 * reads. A failed refresh rejects the whole run: a rebuild that reported
 * success after dying part way would leave the operator believing the repair
 * had happened.
 */

import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

import { CRM_ACCOUNTS_COLLECTION, type CrmProjector } from "./accounts";
import { CRM_BILLING_COLLECTION } from "./billing";

export type CrmBackfillResult = {
  discovered: number;
  refreshed: number;
  deletedStale: number;
};

/** One page of Auth uids. `nextPageToken` is absent on the last page. */
export type CrmAuthUidPage = {
  uids: string[];
  nextPageToken: string | undefined;
};

export type CrmBackfillDependencies = {
  listAuthUids(pageToken: string | undefined): Promise<CrmAuthUidPage>;
  /** Ids of every stored record and Stripe copy. */
  listStoredIds(): Promise<string[]>;
  refreshAccount: CrmProjector["refreshAccount"];
};

export const CRM_BACKFILL_BATCH_SIZE = 10;

/** The Admin SDK's largest page for `listUsers`. */
const AUTH_PAGE_SIZE = 1000;

export async function runCrmBackfill(dependencies: CrmBackfillDependencies): Promise<CrmBackfillResult> {
  const authUids: string[] = [];
  let pageToken: string | undefined;
  do {
    const page = await dependencies.listAuthUids(pageToken);
    authUids.push(...page.uids);
    pageToken = page.nextPageToken;
  } while (pageToken !== undefined);
  const storedIds = await dependencies.listStoredIds();

  // First-seen order, each id once, blanks dropped.
  const accountIds = [...new Set([...authUids, ...storedIds].filter((id) => id.trim() !== ""))];

  let refreshed = 0;
  let deletedStale = 0;
  for (let start = 0; start < accountIds.length; start += CRM_BACKFILL_BATCH_SIZE) {
    const batch = accountIds.slice(start, start + CRM_BACKFILL_BATCH_SIZE);
    // The barrier: the next batch starts only when all ten have finished.
    const outcomes = await Promise.all(batch.map((accountId) => dependencies.refreshAccount(accountId)));
    for (const outcome of outcomes) {
      if (outcome === null) {
        deletedStale += 1;
      } else {
        refreshed += 1;
      }
    }
  }

  return { discovered: accountIds.length, refreshed, deletedStale };
}

/** `listDocuments()` returns references without reading bodies: the cheapest way to list ids. */
export function createProductionBackfillDependencies(projector: CrmProjector): CrmBackfillDependencies {
  return {
    async listAuthUids(pageToken) {
      const page = await getAuth().listUsers(AUTH_PAGE_SIZE, pageToken);
      return { uids: page.users.map((user) => user.uid), nextPageToken: page.pageToken };
    },
    async listStoredIds() {
      const database = getFirestore();
      const [accounts, billing] = await Promise.all([
        database.collection(CRM_ACCOUNTS_COLLECTION).listDocuments(),
        database.collection(CRM_BILLING_COLLECTION).listDocuments(),
      ]);
      return [...accounts, ...billing].map((reference) => reference.id);
    },
    refreshAccount: projector.refreshAccount,
  };
}

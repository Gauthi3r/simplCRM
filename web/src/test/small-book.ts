/**
 * A fixture client trimmed to eight customers, one of each kind a list test
 * needs, so a test can name every row it expects to see.
 *
 * - Yusuf Demir: payment failed, with an overdue follow-up.
 * - Marit Solberg: paying, gone quiet (dormant).
 * - Nadia Haddad: paying, active today, with an alias address.
 * - Victor Dubois: lapsed.
 * - Tomás Ferreira: on trial, active, trial ends in two days.
 * - Inés García: on trial, quiet, trial ends in three days.
 * - Maya Singh: signed up today, never active.
 * - hello@quietfox.example.net: signed up yesterday, no name.
 */

import { createFixturePortalClient } from "@/fixtures/client";
import { createFixtureStore } from "@/fixtures/store";

export const SMALL_BOOK = [
  "yusuf-demir",
  "marit-solberg",
  "nadia-haddad",
  "victor-dubois",
  "tomas-ferreira",
  "ines-garcia",
  "maya-singh",
  "unnamed-1",
] as const;

export async function smallBookClient() {
  const store = createFixtureStore();
  store.update((draft) => {
    draft.accounts = draft.accounts.filter((account) =>
      (SMALL_BOOK as readonly string[]).includes(account.accountId),
    );
  });
  const client = createFixturePortalClient(store, { timeZone: "UTC" });
  await client.signIn();
  return client;
}

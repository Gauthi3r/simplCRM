/**
 * The one place the Firebase SDK is touched.
 *
 * Everything else in the portal goes through `PortalClient`. This module builds
 * the three ports that client needs out of one Firebase app, one `Auth`, and one
 * `httpsCallable` bound to `crmPortalApi`, and nothing else. There is no
 * Firestore instance here on purpose: browser access to every CRM collection is
 * denied by rules, so a `getFirestore()` in this file could only ever be a
 * mistake waiting to be made.
 *
 * Three things are load-bearing:
 *
 * - **`getFunctions(app, functionsRegion)`.** The region comes from
 *   `VITE_FUNCTIONS_REGION` and must match where `crmPortalApi` is deployed.
 *   A mismatch makes every call 404 with nothing that reads as a region
 *   problem, which is why the value is configuration and not a guess.
 * - **`authStateReady()` before every call.** Firebase restores a signed-in user
 *   asynchronously, so `currentUser` is null for the first moments after load.
 *   A callable issued in that window carries no ID token, the server answers
 *   `unauthenticated`, and the operator is bounced to the sign-in screen on
 *   every reload. Awaiting readiness once per call is cheap (it resolves
 *   immediately after the first time), and it removes that whole class of bug
 *   rather than having each screen work around it.
 * - **Lazy initialisation.** Nothing runs at import time, so `main.tsx` can
 *   decide which client to build without this module contacting Firebase, and
 *   the config guard below fails with a sentence rather than inside the SDK.
 */

import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type Auth,
} from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";

import {
  readFirebaseConfig,
  type FirebaseBrowserConfig,
} from "../../config/portal-mode";
import type { FirebasePortalPorts } from "@/lib/firebase-client";

/** The deployed CRM callable. Its region comes from the build configuration. */
const CALLABLE_NAME = "crmPortalApi";
const PORTAL_APP_NAME = "simplcrm";

/** One app for the page's lifetime. A second would mean a second Auth. */
function portalApp(config: FirebaseBrowserConfig): FirebaseApp {
  return (
    getApps().find((app) => app.name === PORTAL_APP_NAME) ??
    initializeApp(
      {
        apiKey: config.apiKey,
        authDomain: config.authDomain,
        projectId: config.projectId,
        appId: config.appId,
      },
      PORTAL_APP_NAME,
    )
  );
}

/**
 * Only this account's own Google identity, and always a fresh chooser.
 *
 * `prompt: "select_account"` matters on a shared machine: without it Google
 * silently reuses whichever account is already signed in, and the operator gets
 * an access denial they cannot explain.
 */
function googleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

export function createFirebasePorts(args: {
  env: Record<string, unknown>;
  appVersion: string;
  builtAt: string;
}): FirebasePortalPorts {
  const config = readFirebaseConfig(args.env);
  const app = portalApp(config);
  const auth: Auth = getAuth(app);
  const callable = httpsCallable<unknown, unknown>(
    getFunctions(app, config.functionsRegion),
    CALLABLE_NAME,
  );

  return {
    appVersion: args.appVersion,
    builtAt: args.builtAt,

    async signIn(): Promise<void> {
      await signInWithPopup(auth, googleProvider());
    },

    async signOut(): Promise<void> {
      await firebaseSignOut(auth);
    },

    async callable(request: unknown): Promise<unknown> {
      await auth.authStateReady();
      const result = await callable(request);
      return result.data;
    },
  };
}

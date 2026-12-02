import { beforeEach, describe, expect, it, vi } from "vitest";

const firebase = vi.hoisted(() => {
  const portalApp = { name: "simplcrm" };
  const unrelatedApp = { name: "unrelated-app" };
  const auth = { authStateReady: vi.fn(async () => {}) };
  const callable = vi.fn(async (request: unknown) => ({ data: request }));
  const provider = { setCustomParameters: vi.fn() };

  return {
    apps: [] as Array<{ name: string }> ,
    portalApp,
    unrelatedApp,
    auth,
    callable,
    provider,
    initializeApp: vi.fn(() => portalApp),
    getApps: vi.fn(() => firebase.apps),
    getAuth: vi.fn(() => auth),
    getFunctions: vi.fn(() => ({ name: "functions" })),
    httpsCallable: vi.fn(() => callable),
    signInWithPopup: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    GoogleAuthProvider: class {
      setCustomParameters = firebase.provider.setCustomParameters;
    },
  };
});

vi.mock("firebase/app", () => ({
  getApps: firebase.getApps,
  initializeApp: firebase.initializeApp,
}));
vi.mock("firebase/auth", () => ({
  getAuth: firebase.getAuth,
  GoogleAuthProvider: firebase.GoogleAuthProvider,
  signInWithPopup: firebase.signInWithPopup,
  signOut: firebase.signOut,
}));
vi.mock("firebase/functions", () => ({
  getFunctions: firebase.getFunctions,
  httpsCallable: firebase.httpsCallable,
}));

import { createFirebasePorts } from "@/lib/firebase";

const ENV = {
  VITE_FIREBASE_API_KEY: "local-build-check",
  VITE_FIREBASE_AUTH_DOMAIN: "demo-project.firebaseapp.com",
  VITE_FIREBASE_PROJECT_ID: "demo-project",
  VITE_FIREBASE_APP_ID: "1:000000000000:web:crm-build-check",
  VITE_FUNCTIONS_REGION: "europe-west3",
};

beforeEach(() => {
  firebase.apps = [];
  firebase.initializeApp.mockClear();
  firebase.getAuth.mockClear();
  firebase.getFunctions.mockClear();
  firebase.httpsCallable.mockClear();
  firebase.signInWithPopup.mockClear();
  firebase.signOut.mockClear();
  firebase.provider.setCustomParameters.mockClear();
  firebase.auth.authStateReady.mockClear();
  firebase.callable.mockClear();
});

describe("createFirebasePorts", () => {
  it("creates and uses its named app instead of an unrelated default app", () => {
    firebase.apps = [firebase.unrelatedApp];

    createFirebasePorts({ env: ENV, appVersion: "1", builtAt: "2026-08-24T00:00:00.000Z" });

    expect(firebase.initializeApp).toHaveBeenCalledWith(
      {
        apiKey: "local-build-check",
        authDomain: "demo-project.firebaseapp.com",
        projectId: "demo-project",
        appId: "1:000000000000:web:crm-build-check",
      },
      "simplcrm",
    );
    expect(firebase.getAuth).toHaveBeenCalledWith(firebase.portalApp);
  });

  it("reuses only its named app and configures the single regional callable", async () => {
    firebase.apps = [firebase.unrelatedApp, firebase.portalApp];
    const ports = createFirebasePorts({
      env: ENV,
      appVersion: "1",
      builtAt: "2026-08-24T00:00:00.000Z",
    });

    expect(firebase.initializeApp).not.toHaveBeenCalled();
    expect(firebase.getFunctions).toHaveBeenCalledWith(
      firebase.portalApp,
      "europe-west3",
    );
    expect(firebase.httpsCallable).toHaveBeenCalledWith(
      { name: "functions" },
      "crmPortalApi",
    );

    await ports.signIn();
    expect(firebase.provider.setCustomParameters).toHaveBeenCalledWith({
      prompt: "select_account",
    });
    expect(firebase.signInWithPopup).toHaveBeenCalledWith(
      firebase.auth,
      expect.any(firebase.GoogleAuthProvider),
    );

    const order: string[] = [];
    firebase.auth.authStateReady.mockImplementationOnce(async () => {
      order.push("ready");
    });
    firebase.callable.mockImplementationOnce(async (request: unknown) => {
      order.push("callable");
      return { data: request };
    });
    await expect(ports.callable({ operation: "today" })).resolves.toEqual({
      operation: "today",
    });
    expect(order).toEqual(["ready", "callable"]);

    await ports.signOut();
    expect(firebase.signOut).toHaveBeenCalledWith(firebase.auth);
  });
});

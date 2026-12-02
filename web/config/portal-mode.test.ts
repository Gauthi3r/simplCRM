import { describe, expect, it } from "vitest";

import {
  assertSupportedPortalMode,
  DEFAULT_FUNCTIONS_REGION,
  readFirebaseConfig,
} from "./portal-mode";

const VALID = {
  VITE_FIREBASE_API_KEY: "local-build-check",
  VITE_FIREBASE_AUTH_DOMAIN: "demo-project.firebaseapp.com",
  VITE_FIREBASE_PROJECT_ID: "demo-project",
  VITE_FIREBASE_APP_ID: "1:000000000000:web:crm-build-check",
};

describe("assertSupportedPortalMode", () => {
  it("accepts the two implemented modes", () => {
    expect(assertSupportedPortalMode("fixture")).toBe("fixture");
    expect(assertSupportedPortalMode("production")).toBe("production");
  });

  it("rejects any other mode, including an empty string", () => {
    for (const mode of ["", "development", "staging", "prod", "FIXTURE"]) {
      expect(() => assertSupportedPortalMode(mode)).toThrow(
        /fixture.*production|production.*fixture/i,
      );
    }
  });

  it("names the supported commands in the failure message", () => {
    expect(() => assertSupportedPortalMode("development")).toThrow(
      "npm run build:fixture",
    );
  });
});

describe("readFirebaseConfig", () => {
  it("accepts a complete configuration and defaults the functions region", () => {
    expect(readFirebaseConfig(VALID)).toEqual({
      apiKey: "local-build-check",
      authDomain: "demo-project.firebaseapp.com",
      projectId: "demo-project",
      appId: "1:000000000000:web:crm-build-check",
      functionsRegion: DEFAULT_FUNCTIONS_REGION,
    });
    expect(DEFAULT_FUNCTIONS_REGION).toBe("us-central1");
  });

  it("reads the functions region when one is set", () => {
    expect(
      readFirebaseConfig({ ...VALID, VITE_FUNCTIONS_REGION: " europe-west3 " }).functionsRegion,
    ).toBe("europe-west3");
    expect(readFirebaseConfig({ ...VALID, VITE_FUNCTIONS_REGION: "" }).functionsRegion).toBe(
      "us-central1",
    );
  });

  it("rejects a functions region that is not a region name", () => {
    for (const wrong of ["https://example.com", "us central1", "US-CENTRAL1"]) {
      expect(() => readFirebaseConfig({ ...VALID, VITE_FUNCTIONS_REGION: wrong })).toThrow(
        "VITE_FUNCTIONS_REGION",
      );
    }
  });

  it("trims surrounding whitespace from a pasted value", () => {
    expect(
      readFirebaseConfig({ ...VALID, VITE_FIREBASE_PROJECT_ID: "  demo-project  " })
        .projectId,
    ).toBe("demo-project");
  });

  it("rejects a missing variable and names it", () => {
    for (const key of Object.keys(VALID)) {
      const partial = { ...VALID };
      delete (partial as Record<string, string>)[key];

      expect(() => readFirebaseConfig(partial)).toThrow(key);
    }
  });

  it("rejects a blank or whitespace-only variable", () => {
    for (const blank of ["", "   ", "\t"]) {
      expect(() =>
        readFirebaseConfig({ ...VALID, VITE_FIREBASE_API_KEY: blank }),
      ).toThrow("VITE_FIREBASE_API_KEY");
    }
  });

  it("rejects a non-string variable", () => {
    expect(() =>
      readFirebaseConfig({ ...VALID, VITE_FIREBASE_API_KEY: 42 }),
    ).toThrow("VITE_FIREBASE_API_KEY");
  });

  it("rejects a placeholder that was never filled in", () => {
    for (const placeholder of [
      "your-api-key",
      "YOUR_API_KEY",
      "<api-key>",
      "changeme",
      "change-me",
      "TODO",
      "placeholder",
      "undefined",
      "null",
      "xxxxxxxx",
    ]) {
      expect(() =>
        readFirebaseConfig({ ...VALID, VITE_FIREBASE_API_KEY: placeholder }),
      ).toThrow(/placeholder/i);
    }
  });

  it("rejects an auth domain that is not a bare host", () => {
    for (const wrong of [
      "https://demo-project.firebaseapp.com",
      "demo-project.firebaseapp.com/",
      "demo project.firebaseapp.com",
      "demo-project.firebaseapp.com:443/path",
    ]) {
      expect(() =>
        readFirebaseConfig({ ...VALID, VITE_FIREBASE_AUTH_DOMAIN: wrong }),
      ).toThrow("VITE_FIREBASE_AUTH_DOMAIN");
    }
  });

  it("accepts a custom auth domain, which Firebase supports", () => {
    expect(
      readFirebaseConfig({
        ...VALID,
        VITE_FIREBASE_AUTH_DOMAIN: "crm.example.com",
      }).authDomain,
    ).toBe("crm.example.com");
  });

  it("rejects an app id that is not a Firebase web app id", () => {
    for (const wrong of [
      "1:000000000000:android:crm",
      "000000000000:web:crm",
      "not-an-app-id",
    ]) {
      expect(() =>
        readFirebaseConfig({ ...VALID, VITE_FIREBASE_APP_ID: wrong }),
      ).toThrow("VITE_FIREBASE_APP_ID");
    }
  });

  /**
   * These four are public Firebase configuration, which is why they are
   * `VITE_*` at all. The guard exists to catch an unconfigured build, not to
   * protect a secret, and nothing that *is* a secret may ever be read from here.
   */
  it("reads only the four public Firebase values and the region", () => {
    const seen: string[] = [];
    const spy = new Proxy(VALID as Record<string, unknown>, {
      get(target, key) {
        if (typeof key === "string") {
          seen.push(key);
        }
        return target[key as string];
      },
      has(target, key) {
        if (typeof key === "string") {
          seen.push(key);
        }
        return key in target;
      },
    });

    readFirebaseConfig(spy);

    expect(seen.toSorted().filter((key, index, all) => all.indexOf(key) === index))
      .toEqual([
        "VITE_FIREBASE_API_KEY",
        "VITE_FIREBASE_APP_ID",
        "VITE_FIREBASE_AUTH_DOMAIN",
        "VITE_FIREBASE_PROJECT_ID",
        "VITE_FUNCTIONS_REGION",
      ]);
  });
});

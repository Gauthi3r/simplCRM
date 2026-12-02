import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

import {
  assertSupportedPortalMode,
  readFirebaseConfig,
} from "./config/portal-mode.ts";

/**
 * One timestamp per build, read at config load.
 *
 * Settings shows it as the deployment time, so it has to be the build's own
 * instant rather than anything computed later at render time.
 */
const BUILT_AT = new Date().toISOString();

const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

/**
 * The path the app is served under, from `VITE_BASE`: `/` by default, or for
 * example `/demo/` when the fixture build is hosted inside another site. The
 * router reads the same value (`import.meta.env.BASE_URL`), so links and deep
 * links work under it.
 */
function basePath(raw: string | undefined): string {
  const value = raw?.trim() ?? "";
  if (value === "" || value === "/") return "/";
  if (!/^\/[A-Za-z0-9._~/-]*$/.test(value)) {
    throw new Error("VITE_BASE must be an absolute path such as /demo/.");
  }
  return value.endsWith("/") ? value : `${value}/`;
}

export default defineConfig(({ command, mode }) => {
  const portalMode = assertSupportedPortalMode(mode);
  const env = loadEnv(mode, process.cwd(), "VITE_");

  /**
   * A production *build* must be configured before it exists.
   *
   * Checking here rather than only at runtime is the difference between a
   * failed command and a deployed bundle that white-screens on load. `command`
   * is part of the condition so `vitest`, which loads this config in its own
   * mode, is never asked for Firebase values it has no reason to hold.
   */
  if (portalMode === "production" && command === "build") {
    readFirebaseConfig(env);
  }

  return {
    base: basePath(process.env.VITE_BASE ?? env.VITE_BASE),
    plugins: [react(), tailwindcss()],
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __APP_BUILT_AT__: JSON.stringify(BUILT_AT),
    },
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    server: {
      host: "127.0.0.1",
    },
    test: {
      environment: "jsdom",
      globals: false,
      setupFiles: ["./src/test/setup.ts"],
      css: false,
      restoreMocks: true,
    },
  };
});

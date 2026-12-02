import { defineConfig } from "astro/config";
import { site } from "./src/config.ts";

export default defineConfig({
  site: site.origin,
  output: "static",
  trailingSlash: "ignore",
  build: { inlineStylesheets: "always" },
  devToolbar: { enabled: false },
  server: { host: "127.0.0.1", port: 4331 },
});

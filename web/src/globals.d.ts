/**
 * Build constants defined by `vite.config.ts`.
 *
 * They are substituted as literals at build time, which is the only way the
 * bundle can know which build it is: the package version comes from
 * `package.json` and the timestamp from the moment the build started. The server
 * cannot supply either, so Settings combines these two with the projection
 * status it does get from the callable.
 */

declare const __APP_VERSION__: string;
declare const __APP_BUILT_AT__: string;

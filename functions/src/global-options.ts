/**
 * Global function options, in a module of their own so they apply before any
 * function is defined.
 *
 * firebase-functions snapshots the global options into each function when it
 * is defined, not when it is deployed, so `setGlobalOptions` has to run
 * before the first `onCall` or `onSchedule`. `./index` imports this module
 * first; keep it that way, and keep this file free of function definitions.
 */

import { setGlobalOptions } from "firebase-functions/v2";

import { config } from "./runtime-config";

setGlobalOptions({ region: config.region, maxInstances: 10 });

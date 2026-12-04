/**
 * The configuration this process runs with: `./config`, or the end-to-end
 * suite's own inside its emulator project (`./emulator-config` says when).
 * `./index` and `./global-options` read it from here.
 */

import { config as shippedConfig } from "./config";
import { selectConfig } from "./emulator-config";

export const { config, emulatorTest } = selectConfig(shippedConfig, process.env);

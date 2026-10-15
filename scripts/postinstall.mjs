// scripts/postinstall.mjs
//
// RF-BIN-POSTINSTALL: package install hook. Schedules Julia/SBCL provisioning
// in the BACKGROUND (detached) so `pi install npm:polyrepl` never blocks on a
// ~150 MB download and no install failure can be caused by a missing network.
//
// This file is intentionally fail-open: EVERY error is swallowed and the
// process exits 0. The runtime bootstrap (`session_start`) and the explicit
// `/polyrepl binaries install` command remain available when this hook does
// not run (npm --ignore-scripts, non-npm installs, etc.).

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

try {
  const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const cli = join(packageRoot, "dist", "cli", "provision-binaries.js");
  if (existsSync(cli)) {
    // Detached: the child keeps downloading after this parent exits; the
    // timeout only guards a pathological hang of the spawn itself.
    spawnSync(process.execPath, [cli, "--postinstall"], { stdio: "ignore", timeout: 15000 });
  } else {
    process.stdout.write(
      "polyrepl: dist/cli/provision-binaries.js not built yet; run the build or `/polyrepl binaries install`.\n",
    );
  }
} catch {
  /* never fail the install */
}
process.exit(0);

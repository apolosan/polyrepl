// scripts/postinstall.mjs
//
// RF-BIN-POSTINSTALL: package install hook. Schedules Julia/SBCL provisioning
// in the BACKGROUND (detached) so `pi install npm:@apolosan/polyrepl` never blocks on a
// ~150 MB download and no install failure can be caused by a missing network.
//
// This file is intentionally fail-open: EVERY error is swallowed and the
// process exits 0. The runtime bootstrap (`session_start`) and the explicit
// `/polyrepl binaries install` command remain available when this hook does
// not run (npm --ignore-scripts, non-npm installs, etc.).
//
// TOOLSURF-F07: the hook records its outcome in the polyrepl state file under
// `__polyrepl_binaries_postinstall__` ("ok" | "failed" | "skipped") so
// `/polyrepl binaries status` can report it later. Test seams (env only):
//   POLYREPL_POSTINSTALL_CLI_OVERRIDE — fake provision-binaries CLI path
//   POLYREPL_POSTINSTALL_STATE_DIR    — state dir for the marker file

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MARKER_KEY = "__polyrepl_binaries_postinstall__";

function stateDir(packageRoot) {
  const override = process.env.POLYREPL_POSTINSTALL_STATE_DIR;
  if (typeof override === "string" && override !== "") return override;
  return join(packageRoot, ".agent");
}

function record(status, packageRoot) {
  try {
    const dir = stateDir(packageRoot);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "polyrepl-state.json");
    let existing = {};
    if (existsSync(file)) {
      try {
        existing = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        existing = {};
      }
    }
    if (existing === null || typeof existing !== "object" || Array.isArray(existing)) existing = {};
    existing[MARKER_KEY] = status;
    writeFileSync(file, JSON.stringify(existing));
  } catch {
    /* never fail the install */
  }
}

let marker = "skipped";
try {
  const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const cli =
    process.env.POLYREPL_POSTINSTALL_CLI_OVERRIDE ??
    join(packageRoot, "dist", "cli", "provision-binaries.js");
  if (existsSync(cli)) {
    // Detached: the child keeps downloading after this parent exits; the
    // timeout only guards a pathological hang of the spawn itself.
    const r = spawnSync(process.execPath, [cli, "--postinstall"], { stdio: "ignore", timeout: 15000 });
    marker = r.status === 0 && !r.error ? "ok" : "failed";
  } else {
    process.stdout.write(
      "polyrepl: dist/cli/provision-binaries.js not built yet; run the build or `/polyrepl binaries install`.\n",
    );
  }
  record(marker, dirname(dirname(fileURLToPath(import.meta.url))));
} catch {
  try {
    record("failed", dirname(dirname(fileURLToPath(import.meta.url))));
  } catch {
    /* never fail the install */
  }
}
process.exit(0);

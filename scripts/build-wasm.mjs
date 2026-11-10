// RF-WASM-01 — build the WASM core and place the artifact.
//
// The Rust toolchain is OPTIONAL for consumers: `bun run build` (the TypeScript
// build) never requires Rust, and the extension degrades to the TypeScript
// implementation when the binary is absent (RF-WASM-06). This script is the
// opt-in path:
//
//   bun run build:wasm
//
// It regenerates the i18n projection, compiles the crate for
// `wasm32-unknown-unknown`, and copies the artifact to BOTH
// `assets/polyrepl_core.wasm` (the committed source of truth) and
// `dist/polyrepl_core.wasm` (the published layout).
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CRATE = resolve(ROOT, "crates", "polyrepl-core");
const ARTIFACT = resolve(CRATE, "target", "wasm32-unknown-unknown", "release", "polyrepl_core.wasm");
const ASSETS = resolve(ROOT, "assets");
const DIST = resolve(ROOT, "dist");

function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: "inherit" });
}

/** Run a TypeScript generator with the project runtime (Bun is the default). */
function runTs(script) {
  const bun = process.env.POLYREPL_BUN ?? "bun";
  try {
    run(bun, [script], ROOT);
    return;
  } catch {
    // Bun is unavailable — fall back to the Node TS loader.
    run(process.execPath, ["--experimental-strip-types", script], ROOT);
  }
}

function main() {
  // 1. Regenerate the i18n projection so the catalogs and the core cannot drift.
  runTs(resolve(ROOT, "scripts", "gen-rust-i18n.ts"));

  // 2. Compile the core for the freestanding target.
  run("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown"], CRATE);

  if (!existsSync(ARTIFACT)) {
    throw new Error(`cargo did not produce ${ARTIFACT}`);
  }

  // 3. Publish the artifact: the committed asset AND the dist layout.
  mkdirSync(ASSETS, { recursive: true });
  copyFileSync(ARTIFACT, resolve(ASSETS, "polyrepl_core.wasm"));
  if (existsSync(DIST)) {
    copyFileSync(ARTIFACT, resolve(DIST, "polyrepl_core.wasm"));
  }

  const bytes = statSync(resolve(ASSETS, "polyrepl_core.wasm")).size;
  process.stdout.write(`polyrepl_core.wasm built (${bytes} bytes)\n`);

  // 4. Record the build identity (sources + corpus + artifact bytes) so a source
  //    edit without a rebuild is caught by tests/unit/wasm-core-artifact-freshness.
  runTs(resolve(ROOT, "scripts", "wasm-build-id.ts"));
}

main();

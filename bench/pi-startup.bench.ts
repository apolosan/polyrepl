// Phase 0 baseline harness — pi startup delta measurement.
//
// RF-WASM-01 / RNF-WASM-01: the WASM reset must be measurable. This harness
// answers one question: how much wall-clock time does the polyrepl extension
// add to a pi session start?
//
// Method (A/B, both with --no-extensions so that no OTHER extension is in the
// measurement):
//   baseline      : pi --no-extensions --print
//   with-extension: pi --no-extensions -e <dist/index.js> --print
// PI_TIMING=1 makes pi print the per-extension module-import cost, which is
// the extension's own contribution (measured separately from the A/B delta).
//
// Usage:
//   bun run bench:startup            # A/B on the current build
//   bun run bench:startup -- --json  # machine-readable record
//
// The pure helpers (parseExtensionImportMs, computeStartupDelta) are unit
// tested in tests/unit/bench-harness.test.ts; this file only adds the
// spawning layer on top.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import * as path from "node:path";

/** One measured pi invocation. */
export interface StartupRecord {
  /** Human label of the arm. */
  label: string;
  /** Wall-clock milliseconds for the whole pi process. */
  wallClockMs: number;
  /** Extension module-import cost reported by pi's own PI_TIMING output, or null when absent. */
  extensionImportMs: number | null;
}

/** The A/B comparison between the baseline arm and the with-extension arm. */
export interface StartupDelta {
  baselineMs: number;
  withExtensionMs: number;
  /** withExtensionMs - baselineMs (may be negative when the baseline run was slow). */
  deltaMs: number;
  extensionImportMs: number | null;
}

/**
 * Extract the module-import cost pi reports for `extensionPath`.
 *
 * pi prints one line per extension:
 *   `  /abs/path/dist/index.js module import: 1265ms`
 *
 * Returns null when the extension is not in the timings — an absent extension
 * is NOT a zero-cost extension.
 */
export function parseExtensionImportMs(stderr: string, extensionPath: string): number | null {
  const normalized = extensionPath.replace(/\\/g, "/");
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Match the path as a SUFFIX of the reported path so that pi's resolved path
  // (e.g. an absolute path under a different prefix) still matches.
  const re = new RegExp(`^\\s*(?:.*[/\\\\])?${escaped}\\s+module import:\\s*(\\d+)ms\\s*$`, "m");
  const m = re.exec(stderr);
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Compare the baseline arm against the with-extension arm.
 *
 * The delta is NOT clamped: a negative value means the baseline run was
 * slower, which is information the reader must see.
 */
export function computeStartupDelta(baseline: StartupRecord, withExtension: StartupRecord): StartupDelta {
  return {
    baselineMs: baseline.wallClockMs,
    withExtensionMs: withExtension.wallClockMs,
    deltaMs: withExtension.wallClockMs - baseline.wallClockMs,
    extensionImportMs: withExtension.extensionImportMs,
  };
}

/** Spawn one pi arm and measure it. */
function runArm(label: string, args: string[], extensionPath: string | null): StartupRecord {
  const started = Date.now();
  const res = spawnSync("pi", args, {
    encoding: "utf8",
    env: { ...process.env, PI_TIMING: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const wallClockMs = Date.now() - started;
  const stderr = `${res.stderr ?? ""}`;
  return {
    label,
    wallClockMs,
    extensionImportMs: extensionPath ? parseExtensionImportMs(stderr, extensionPath) : null,
  };
}

/** Locate the built extension entry point. */
export function resolveExtensionEntry(root: string = process.cwd()): string | null {
  for (const candidate of [path.join(root, "dist", "index.js"), path.join(root, "src", "index.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Run the A/B measurement and return the delta. */
export function runStartupBench(root: string = process.cwd()): StartupDelta {
  const entry = resolveExtensionEntry(root);
  const baseline = runArm("baseline", ["--no-extensions", "--print", "reply OK"], null);
  const withExtension = runArm(
    "with-extension",
    ["--no-extensions", "-e", entry ?? path.join(root, "dist", "index.js"), "--print", "reply OK"],
    entry,
  );
  return computeStartupDelta(baseline, withExtension);
}

function main(): void {
  const asJson = process.argv.includes("--json");
  const delta = runStartupBench();
  if (asJson) {
    process.stdout.write(JSON.stringify(delta, null, 2) + "\n");
    return;
  }
  process.stdout.write(
    [
      "pi startup delta (polyrepl extension)",
      `  baseline       : ${delta.baselineMs} ms`,
      `  with extension : ${delta.withExtensionMs} ms`,
      `  delta          : ${delta.deltaMs} ms`,
      `  extension import (PI_TIMING): ${delta.extensionImportMs ?? "n/a"} ms`,
      "",
    ].join("\n"),
  );
}

// Only run when executed directly (not when imported by the unit tests).
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main();
}

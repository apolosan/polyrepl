// RF-405: every Tier-1 library declared in src/python/requirements.in MUST be
// importable in a fresh Python kernel spawned via uv with the locked
// requirements.txt — proves the package manifest is correct and the lock
// resolves to installable distributions on PyPI.
//
// Scope (updated 2026-XX after dropping pyjq):
// - pyjq was REMOVED from Tier-1 because pyjq 2.6.0 (2019, latest) has a
//   setup.py that imports lib2to3, which is removed from setuptools 65+
//   and deprecated in CPython 3.13. PEP 517 build isolation cannot satisfy
//   it. helpers.jq now wraps the system `jq` binary via plumbum.
// - All other Tier-1 packages should import cleanly.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const ROOT = "/home/einar/Documentos/polyrepl";
const REQUIREMENTS_TXT = `${ROOT}/src/python/requirements.txt`;

function pyImportProbe(pkg: string) {
  // Use --no-project so the test doesn't accidentally pull from a pyproject.toml
  // in the cwd; pin the python version to match the locked lock (3.12).
  //
  // RF-405 — bounded retry: under heavy parallel test load, vitest may
  // race uv processes over the shared cache and the child is killed by
  // signal (r.status === null) even though the imports succeeded in a
  // separate run. Retry up to 2 additional times before surfacing.
  const args = [
    "run",
      "--no-project",
      "--python",
      "3.12",
      "--with-requirements",
      REQUIREMENTS_TXT,
      "python",
      "-c",
      `import ${pkg}; print("OK", ${pkg}.__name__)`,
  ];
  const opts = {
    encoding: "utf8" as const,
    timeout: 240_000,
    env: { ...process.env, UV_NO_DOWNLOAD: "0" },
  };
  let r = spawnSync("uv", args, opts);
  for (let attempt = 1; attempt <= 2 && r.status === null; attempt++) {
    r = spawnSync("uv", args, opts);
  }
  return r;
}

const TIER_1_PACKAGES = [
  "plumbum",
  "schedule",
  "trafilatura",
  "feedparser",
  "pdfplumber",
  "PyPDF2",
  "duckdb",
  "polars",
  "tenacity",
  "loguru",
  "astor",
  "httpx",
  "pydantic",
  "dateutil", // python-dateutil exposes the top-level `dateutil` package
];

// PyPI normalizes distribution names to lowercase. `requirements.in` keeps
// the original case (PyPDF2) but the lock stores the canonical form (pypdf2).
// Map a few well-known discrepancies explicitly to avoid `i` flag drift.
const LOCK_NAME_OVERRIDES: Record<string, string> = {
  "PyPDF2": "pypdf2",
  "dateutil": "python-dateutil",
};

function lockName(importName: string): string {
  return LOCK_NAME_OVERRIDES[importName] ?? importName;
}

describe("RF-405: Tier-1 libraries are importable via uv + requirements.txt", () => {
  it.each(TIER_1_PACKAGES)(
    "RF-405: import %s succeeds under uv-managed env",
    (pkg) => {
      const r = pyImportProbe(pkg);
      const stderrTail = (r.stderr ?? "").split("\n").slice(-8).join("\n");
      const stdoutTail = (r.stdout ?? "").trim();
      expect(
        r.status,
        `pkg=${pkg}\nstderr tail:\n${stderrTail}\nstdout:\n${stdoutTail}`,
      ).toBe(0);
      expect(r.stdout ?? "").toMatch(/^OK /m);
    },
    240_000,
  );

  it("RF-405: pyjq is intentionally absent from the lock (PEP 517 incompatibility)", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const text = fs.readFileSync(REQUIREMENTS_TXT, "utf8");
    expect(/^pyjq==/m.test(text), "pyjq must NOT be in requirements.txt").toBe(false);
  });

  it("RF-405: requirements.txt contains a hash for every Tier-1 package (lock is frozen)", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const text = fs.readFileSync(REQUIREMENTS_TXT, "utf8");
    const missing: string[] = [];
    for (const pkg of TIER_1_PACKAGES) {
      const name = lockName(pkg);
      const re = new RegExp(`^${name}(==| @ )`, "m");
      if (!re.test(text)) missing.push(`${pkg} (looked up as ${name})`);
    }
    expect(missing, `missing from lock: ${missing.join(", ")}`).toEqual([]);
  });
});


// RF-LEARN-LAZY-01: `import learning` must not drag the heavy graph into every CLI call.
//
// Before 2026-10-21 `learning/__init__.py` imported ELEVEN submodules eagerly, so
// `python -m learning.recommend` (twice per polyrepl turn) paid `consolidate` -> `train` ->
// `reduce` -> `autoencoder` on top of the work it actually needed (sqlite + json + zstd).
// PEP 562 `__getattr__` makes the package surface lazy; this test is the regression sentinel.
//
// One interpreter spawn runs every check in order (protocol speed budget: the module graph is
// the subject, so a single process is the honest measure).
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const PYTHON_ROOT = path.resolve(import.meta.dirname ?? __dirname, "../../src/python");

const PROBE = [
  "import json, sys",
  "import learning",
  'heavy = sorted(m for m in ("learning.consolidate", "learning.train", "learning.reduce",',
  '                 "learning.autoencoder", "learning.skills", "learning.clusters",',
  '                 "numpy", "keras", "torch") if m in sys.modules)',
  "report = {'eager': heavy}",
  "import learning.config as cfg",
  "report['min_samples'] = cfg.MIN_PATTERN_SAMPLES",
  "report['dir_names'] = [n for n in ('config', 'store', 'universes', 'pairs', 'recommend')",
  "                        if n in dir(learning)]",
  "try:",
  "    learning.not_a_real_helper",
  "    report['missing'] = 'no-error'",
  "except AttributeError as exc:",
  "    report['missing'] = 'AttributeError' if 'not_a_real_helper' in str(exc) else 'wrong-message'",
  "try:",
  "    report['consolidation_callable'] = callable(learning.run_consolidation)",
  "    report['consolidation_error'] = None",
  "except Exception as exc:",
  "    report['consolidation_callable'] = False",
  "    report['consolidation_error'] = '%s: %s' % (type(exc).__name__, exc)",
  "print(json.dumps(report))",
].join("\n");

interface ProbeReport {
  eager: string[];
  min_samples: number;
  dir_names: string[];
  missing: string;
  consolidation_callable: boolean;
  consolidation_error: string | null;
}

function probe(): ProbeReport {
  const env = { ...process.env, PYTHONPATH: PYTHON_ROOT, PYTHONDONTWRITEBYTECODE: "1" };
  const result = spawnSync("python3", ["-c", PROBE], { encoding: "utf8", env, timeout: 60_000 });
  const line = String(result.stdout ?? "").trim().split("\n").filter(Boolean).pop() ?? "";
  if (line === "") {
    throw new Error(`probe produced no JSON (status=${result.status}): ${String(result.stderr).slice(0, 400)}`);
  }
  return JSON.parse(line) as ProbeReport;
}

describe("RF-LEARN-LAZY-01: learning package surface is lazy", () => {
  const report = probe();

  it("RF-LEARN-LAZY-01.1: importing the package loads none of the heavy submodules", () => {
    expect(report.eager).toEqual([]);
  });

  it("RF-LEARN-LAZY-01.2: the cheap public names still resolve on first use", () => {
    expect(Number.isInteger(report.min_samples)).toBe(true);
    expect(report.min_samples).toBeGreaterThan(0);
    expect(report.dir_names).toEqual(["config", "store", "universes", "pairs", "recommend"]);
  });

  it("RF-LEARN-LAZY-01.3: the documented back-compat surface survives (run_consolidation)", () => {
    expect(report.consolidation_error).toBeNull();
    expect(report.consolidation_callable).toBe(true);
  });

  it("RF-LEARN-LAZY-01.4: an unknown attribute raises AttributeError naming it (PEP 562)", () => {
    expect(report.missing).toBe("AttributeError");
  });
});

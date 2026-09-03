// RF-405/Step 3: every Tier-1 + engine-surface pack declared in
// src/python/helpers/framework.py's auto-register tuple MUST be importable
// AND have all its public functions callable under uv + locked requirements.
//
// This single integration test validates Step 3 end-to-end:
//   shell, schedule, webextract, feeds, pdf, duck, df, retry, log
//   (Tier-1 wrappers — need Tier-1 libraries installed)
// PLUS the 4 engine-surface packs:
//   psutil, ast_engine, resource_limit, traceback_format
// PLUS extended path/validate (pathlib + pydantic additions).
//
// Spawns a subprocess via uv run --with-requirements so all libraries are
// available in the kernel.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const ROOT = "/home/einar/Documentos/polyrepl";
const REQUIREMENTS_TXT = `${ROOT}/src/python/requirements.txt`;

function pyWithUv(src: string) {
  return spawnSync(
    "uv",
    [
      "run", "--no-project", "--python", "3.12",
      "--with-requirements", REQUIREMENTS_TXT,
      "python", "-c", src,
    ],
    { encoding: "utf8", timeout: 240_000, env: { ...process.env, UV_NO_DOWNLOAD: "0" } },
  );
}

// The 15 packs added in Step 3 (12 new + 2 extended + 1 from user-confirmed
// request for sh). Each lists the public function names that MUST exist.
const STEP3_PACKS: Record<string, string[]> = {
  shell: ["cmd", "run", "run_batch", "sh_command", "sh_ls", "sh_git"],
  schedule: ["every", "every_seconds", "every_minutes", "every_hours", "do", "run_pending", "cancel", "clear"],
  webextract: ["text", "metadata", "extract"],
  feeds: ["parse", "entries", "latest"],
  pdf: ["text", "tables", "metadata", "pages", "pypdf2_low_level"],
  duck: ["sql", "read_csv", "read_parquet", "read_json"],
  df: ["read_csv", "read_parquet", "scan_csv", "concat"],
  retry: ["retry", "Retrying"],
  log: ["info", "warning", "error", "exception", "bind", "add_sink"],
  psutil: ["virtual_memory", "cpu_percent", "disk_usage", "list_processes", "kill_process", "cpu_count"],
  ast_engine: ["parse_text", "walk", "find_node", "last_node", "validate_syntax", "round_trip", "find_dangerous_calls"],
  resource_limit: ["set_memory_limit_mb", "set_cpu_seconds", "set_file_size_limit_mb", "get_memory_limit", "get_cpu_limit"],
  traceback_format: ["format_exception", "format_last", "frames", "safe_exc_info"],
  path: ["basename", "dirname", "is_absolute", "join", "resolve", "root", "Path", "exists", "is_file", "is_dir", "parent", "name", "suffix", "glob", "read_text", "write_text"],
  validate: ["against_schema", "pydantic_schema", "pydantic_validate"],
};

describe("RF-405/Step 3: all new helper packs importable + functions callable under uv + requirements.txt", () => {
  // Verify framework auto-register picked them all up
  it("framework auto-register covers all 14 Step 3 packs", () => {
    const r = pyWithUv(`
import sys, os, json
sys.path.insert(0, "${ROOT}/src/python/helpers")
sys.path.insert(0, "${ROOT}/src/python")
import framework
catalog = framework.list_helpers()
packs = sorted({n.split(".")[0] for n in catalog})
required = sorted(${JSON.stringify(Object.keys(STEP3_PACKS))})
missing = [p for p in required if p not in packs]
print("MISSING", json.dumps(missing))
print("NPACKS", len(packs))
print("NFUNCS", len(catalog))
`);
    expect(r.status).toBe(0);
    const m = /MISSING (\[.*?\])/.exec(r.stdout ?? "");
    expect(m).not.toBeNull();
    const missing = JSON.parse(m![1]!);
    expect(missing, `missing packs: ${missing.join(", ")}`).toEqual([]);
  });

  // Verify every registered function is actually callable
  it.each(Object.entries(STEP3_PACKS))(
    "pack '%s' exposes all advertised functions and they are callable",
    (pack, expectedFns) => {
      const expected = JSON.stringify(expectedFns);
      const r = pyWithUv(`
import sys, os, json
sys.path.insert(0, "${ROOT}/src/python/helpers")
sys.path.insert(0, "${ROOT}/src/python")
import framework
mod = framework._PACKS.get(${JSON.stringify(pack)})
if mod is None:
    print("NOMOD", ${JSON.stringify(pack)})
else:
    names = dir(mod)
    missing = [n for n in ${expected} if n not in names]
    callables = [n for n in ${expected} if n in names and not callable(getattr(mod, n, None))]
    print("DATA", json.dumps({
        "pack": ${JSON.stringify(pack)},
        "missing": missing,
        "not_callable": callables,
        "found": len([n for n in ${expected} if n in names]),
        "expected": len(${expected}),
    }))
`);
      expect(r.status).toBe(0);
      const m = /DATA (\{.*\})/s.exec(r.stdout ?? "");
      expect(m, `stdout: ${r.stdout}`).not.toBeNull();
      const data = JSON.parse(m![1]!);
      expect(data.missing, `pack ${pack} missing: ${data.missing.join(", ")}`).toEqual([]);
      expect(data.not_callable, `pack ${pack} not callable: ${data.not_callable.join(", ")}`).toEqual([]);
      expect(data.found).toBe(data.expected);
    },
    240_000,
  );
});


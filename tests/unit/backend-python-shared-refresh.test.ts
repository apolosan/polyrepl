/**
 * RF-XLANG-03 (Python surface) — a pooled kernel must see keys another REPL published.
 *
 * The snippet is executed by a REAL `python3` with a fake `AGENT_STATE`, so the test proves
 * the merge semantics (missing-only, envelope unwrap, corrupt-file safety) without needing
 * an ipykernel.
 */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PythonBackend } from "../../src/repl/backend-python.js";

const dirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-pyrefresh-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function runSnippet(jsonPath: string, localState: Record<string, unknown>): Record<string, unknown> {
  const snippet = new PythonBackend().sharedRefreshSnippet(jsonPath);
  // JSON booleans are not Python literals: decode through json so any JSON-safe value works.
  const program = `import json as _j\nAGENT_STATE = _j.loads(${JSON.stringify(JSON.stringify(localState))})\n${snippet}\nprint(_j.dumps(AGENT_STATE, sort_keys=True))`;
  const out = execFileSync("python3", ["-c", program], { encoding: "utf8" });
  return JSON.parse(out.trim());
}

describe("RF-XLANG-03: Python shared-state refresh", () => {
  it("RF-XLANG-05 (amends RF-XLANG-03): adds a published key and overwrites the stale local copy of an existing key", () => {
    const d = tmp();
    const json = path.join(d, "agent_state.json");
    fs.writeFileSync(json, JSON.stringify({ fresh: { n: 1 }, shared: "from-other" }));
    const merged = runSnippet(json, { shared: "local-wins", mine: true });
    expect(merged).toEqual({ fresh: { n: 1 }, shared: "from-other", mine: true });
  });

  it("unwraps the legacy typed envelope and merges its data", () => {
    const d = tmp();
    const json = path.join(d, "agent_state.json");
    fs.writeFileSync(
      json,
      JSON.stringify({ version: 1, backend: "lisp", created_at: "2026-01-01T00:00:00Z", data: { legacy: 7 } }),
    );
    expect(runSnippet(json, {})).toEqual({ legacy: 7 });
  });

  it("ignores a corrupt file and keeps the local state", () => {
    const d = tmp();
    const json = path.join(d, "agent_state.json");
    fs.writeFileSync(json, "{not json");
    expect(runSnippet(json, { keep: 1 })).toEqual({ keep: 1 });
  });

  it("is a no-op when the shared map does not exist", () => {
    expect(runSnippet(path.join(tmp(), "absent.json"), { keep: 1 })).toEqual({ keep: 1 });
  });
});

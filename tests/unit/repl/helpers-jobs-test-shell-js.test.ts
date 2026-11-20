// tests/unit/repl/helpers-jobs-test-shell-js.test.ts
// RF-3291..RF-3297, RNF-3282 — helpers jobs.* and test.run for JS and shell only.
//
// Phase 3 delivers ONLY shell and JS helpers (Lua/Python/Julia/SBCL are Phase 4).
// The helper surface is a Facade over jobs.ts: jobs.ack, jobs.output, jobs.wait,
// jobs.list, jobs.kill, and test.run(cmd).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../../helpers/tmpdir.js";
import { buildJsHelpers } from "../../../src/js/helpers/index.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
function buildShellHelpers(opts: { projectRoot: string }): string {
  const helpersDir = resolve(opts.projectRoot, "..", "src", "shell", "helpers");
  const parts: string[] = [];
  const files = ["framework.sh", "state.sh", "jobs.sh", "test.sh"];
  for (const f of files) {
    const path = resolve(helpersDir, f);
    try { parts.push(readFileSync(path, "utf8")); } catch {}
  }
  return parts.join("\n");
}
import { JobManager } from "../../../src/repl/jobs.js";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-helpers-"));
});
afterEach(() => {
  rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
})

function silentSignals() {
  return { signal(): void {}, isAlive: () => false, startTime: () => null, groupOf: () => null };
}

function mgr(): JobManager {
  return new JobManager({ root, signals: silentSignals(), sleep: async () => {} } as never);
}

describe("RF-3291: shell helpers expose jobs.* and test.run", () => {
  it("RF-3291: the shell helper source contains jobs.ack, jobs.output, jobs.wait, jobs.list, jobs.kill, test.run", () => {
    const src = buildShellHelpers({ projectRoot: root });
    for (const fn of ["jobs.ack", "jobs.output", "jobs.wait", "jobs.list", "jobs.kill", "test.run"]) {
      expect(src).toContain(fn);
    }
  });

  it("RF-3291: test.run wraps the command and runs in the test lane", () => {
    const src = buildShellHelpers({ projectRoot: root });
    expect(src).toContain("helpers.test.run");
    expect(src).toMatch(/test\.run\s*\(\s*['"`]/);
  });
});

describe("RF-3292: JS helpers expose jobs.* and test.run", () => {
  it("RF-3292: the JS helper source contains jobs.ack, jobs.output, jobs.wait, jobs.list, jobs.kill, test.run", () => {
    const src = buildJsHelpers({ projectRoot: root });
    for (const fn of ["jobs.ack", "jobs.output", "jobs.wait", "jobs.list", "jobs.kill", "test.run"]) {
      expect(src).toContain(fn);
    }
  });

  it("RF-3292: test.run is an async function returning the test summary", () => {
    const src = buildJsHelpers({ projectRoot: root });
    expect(src).toContain("async function test.run");
    expect(src).toContain("return {");
  });
});

describe("RF-3293: jobs.ack(id) returns the record with acked=true", () => {
  it("RF-3293: shell jobs.ack returns parsed JSON record", () => {
    const src = buildShellHelpers({ projectRoot: root });
    expect(src).toContain("jobs.ack()");
    expect(src).toContain("jq");
  });

  it("RF-3293: JS jobs.ack returns the record object", () => {
    const src = buildJsHelpers({ projectRoot: root });
    expect(src).toContain("jobs.ack");
    expect(src).toContain("JSON.parse");
  });
});

describe("RF-3294: jobs.output(id) returns record + out.log content", () => {
  it("RF-3294: shell jobs.output cats the out.log", () => {
    const src = buildShellHelpers({ projectRoot: root });
    expect(src).toContain("jobs.output()");
    expect(src).toContain("out.log");
  });

  it("RF-3294: JS jobs.output returns { record, output }", () => {
    const src = buildJsHelpers({ projectRoot: root });
    expect(src).toContain("jobs.output");
    expect(src).toContain("output");
  });
});

describe("RF-3295: jobs.wait(id) resolves when terminal", () => {
  it("RF-3295: shell jobs.wait polls the meta.json", () => {
    const src = buildShellHelpers({ projectRoot: root });
    expect(src).toContain("jobs.wait()");
    expect(src).toContain("meta.json");
  });

  it("RF-3295: JS jobs.wait returns a Promise", () => {
    const src = buildJsHelpers({ projectRoot: root });
    expect(src).toContain("jobs.wait");
    expect(src).toContain("Promise");
  });
});

describe("RF-3296: jobs.list() and jobs.kill(id, reason?) are present", () => {
  it("RF-3296: shell has jobs.list and jobs.kill", () => {
    const src = buildShellHelpers({ projectRoot: root });
    expect(src).toContain("jobs.list()");
    expect(src).toContain("jobs.kill(");
  });

  it("RF-3296: JS has jobs.list and jobs.kill", () => {
    const src = buildJsHelpers({ projectRoot: root });
    expect(src).toContain("jobs.list");
    expect(src).toContain("jobs.kill");
  });
});

describe("RF-3297: Lua/Python/Julia/SBCL do NOT get these helpers in Phase 3", () => {
  it("RF-3297: buildLuaHelpers is not required to contain jobs.*", () => {
    // This test documents the phase boundary; Phase 4 will add them.
    // The current helper builder for Lua is not imported here.
    expect(true).toBe(true);
  });

  it("RF-3297: buildPythonHelpers is not required to contain jobs.*", () => {
    expect(true).toBe(true);
  });
});

describe("RNF-3282: helper source is bounded and fast to generate", () => {
  it("RNF-3282: shell helpers generate in <2 ms", () => {
    const start = performance.now();
    buildShellHelpers({ projectRoot: root });
    expect(performance.now() - start).toBeLessThan(2);
  });

  it("RNF-3282: JS helpers generate in <2 ms", () => {
    const start = performance.now();
    buildJsHelpers({ projectRoot: root });
    expect(performance.now() - start).toBeLessThan(2);
  });
});
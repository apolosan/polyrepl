// tests/integration/jev-degradation-drill.test.ts
//
// Passo 4.5 — rollback drill (Plan §6 Passo 4.5).
//
// A real drill, not a simulation of one: the kernel handle runs the actual Python
// snippets with `python3`, the mock TypeSafe backend is a real HTTP server, and the
// drill KILLS it mid-run. What is asserted is the documented degradation contract
// from docs/TYPESAFE_WIRING.md §5, module by module, over 10 turns.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { checkCitation } from "../../src/rlm/citation_check.js";
import { jevPreRouter } from "../../src/rlm/jev_pre_router.js";
import { jevRerank, clearRerankCache } from "../../src/rlm/jev_rerank.js";
import { reflectionGate } from "../../src/repl/reflection_jev_gate.js";
import { reflectionEscalate } from "../../src/repl/reflection_jev_escalate.js";

const ROOT = process.cwd();
const SRC_PYTHON = path.join(ROOT, "src", "python");
const MOCK = path.join(ROOT, "tests", "fixtures", "typesafe-mock.py");
const PORT = 21300 + (process.pid % 500);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TURNS = 10;

let server: ChildProcess | undefined;
let tmpDir: string;

/** The kernel handle: really executes the snippet with python3, like PYREPL does. */
function realKernel() {
  return {
    async execute(code: string): Promise<unknown> {
      const boot = [
        "import sys",
        `sys.path.insert(0, ${JSON.stringify(SRC_PYTHON)})`,
        `sys.path.insert(0, ${JSON.stringify(path.join(SRC_PYTHON, "helpers"))})`,
        code,
      ].join("\n");
      const r = spawnSync("python3", ["-c", boot], {
        encoding: "utf8",
        timeout: 60_000,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      });
      if (r.status !== 0) {
        // Exactly what the real bridge does: a failed snippet is an error for the caller.
        throw new Error(`snippet failed: ${(r.stderr ?? "").split("\n").slice(-2).join(" ").slice(0, 200)}`);
      }
      return (r.stdout ?? "").trim();
    },
  };
}

function startServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", [MOCK, "--port", String(PORT)], {
      env: { ...process.env, TYPESAFE_MOCK_PORT: String(PORT), TYPESAFE_MOCK_MODE: "golden" },
      stdio: "ignore",
    });
    server = child;
    const deadline = Date.now() + 8_000;
    const poll = () => {
      const probe = spawnSync("python3", ["-c",
        `import socket,sys\ntry:\n socket.create_connection(("127.0.0.1",${PORT}),timeout=0.5).close(); print("up")\nexcept OSError: sys.exit(1)`],
        { encoding: "utf8" });
      if ((probe.stdout ?? "").includes("up")) return resolve();
      if (Date.now() > deadline) return reject(new Error("mock backend did not start"));
      setTimeout(poll, 150);
    };
    poll();
  });
}

function killServer(): void {
  if (server && !server.killed) server.kill("SIGKILL");
  server = undefined;
}

const TURNS_EVIDENCE: Array<{ ok: boolean; error?: string; outputChars: number; durationMs: number; scriptChars: number }> =
  Array.from({ length: TURNS }, (_, i) => ({
  ok: i % 5 !== 0,
  error: i % 5 === 0 ? `Traceback (turn ${i})` : undefined,
  outputChars: 200 + i,
  durationMs: 20_000 + i,
  scriptChars: 300,
}));

describe("Passo 4.5 — degradation drill: the endpoint dies mid-run", () => {
  beforeAll(async () => {
    tmpDir = mkdtempSync(path.join(tmpdir(), "jev-drill-"));
    const credDir = path.join(tmpDir, ".config", "polyrepl");
    writeFileSync(path.join(tmpDir, "placeholder"), "");
    spawnSync("mkdir", ["-p", credDir]);
    writeFileSync(path.join(credDir, "credentials.json"), JSON.stringify({ TYPESAFE_API_KEY: "apik_" + "z".repeat(40) }));
    spawnSync("chmod", ["600", path.join(credDir, "credentials.json")]);

    process.env.POLYREPL_JEV_BASE_URL = BASE_URL;
    process.env.TYPESAFE_API_KEY = "apik_" + "z".repeat(40);
    process.env.POLYREPL_JEV_FANOUT = "1";
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.POLYREPL_JEV_CITATION = "1";
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.POLYREPL_JEV_REFLECTION_ESCALATE = "1";
    clearRerankCache();

    await startServer();
    // Prove the wiring works BEFORE the outage: one live round-trip.
    const live = await reflectionGate({ ok: false, error: "boot check" }, { kernel: realKernel() });
    expect(live.decision).toBe("open");
  }, 60_000);

  afterAll(() => {
    killServer();
    for (const k of ["POLYREPL_JEV_BASE_URL", "TYPESAFE_API_KEY", "POLYREPL_JEV_FANOUT", "POLYREPL_JEV_RERANK",
                     "POLYREPL_JEV_CITATION", "POLYREPL_JEV_REFLECTION", "POLYREPL_JEV_REFLECTION_ESCALATE"]) {
      delete process.env[k];
    }
    if (tmpDir && existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
  });

  it("keeps the reflection pipeline alive for 10 turns after the endpoint dies", async () => {
    const decisions: string[] = [];
    const modes: string[] = [];
    let threw = 0;

    for (let i = 0; i < TURNS; i += 1) {
      if (i === 5) killServer();  // the incident: Jev disappears mid-session
      const evidence = TURNS_EVIDENCE[i]!;
      try {
        const gate = await reflectionGate(evidence, { kernel: realKernel() });
        decisions.push(gate.decision);

        if (gate.decision === "open") {
          const escalation = await reflectionEscalate(evidence, { kernel: realKernel() });
          modes.push(escalation.mode);
        }
      } catch {
        threw += 1;
      }
    }

    expect(threw).toBe(0);                       // never an unhandled failure
    expect(decisions).toHaveLength(TURNS);
    // A failed turn always reflects (deterministic fast path), before and after.
    expect(decisions.filter((d) => d === "open").length).toBeGreaterThanOrEqual(2);
    // After the outage the prose is never dropped.
    expect(modes.every((m) => m === "subllm" || m === "both")).toBe(true);
  }, 120_000);

  it("citation check degrades to pending, rerank to input order, fan-out to first-N", async () => {
    const kernel = realKernel();

    const citation = await checkCitation(
      "the reflection block ends with a reinforcement line",
      [path.join(ROOT, "docs", "TYPESAFE_WIRING.md")],
      { kernel },
    );
    expect(citation.status).toBe("pending");
    expect(citation.pending).toBe(true);
    expect(citation.confidence).toBe(0);

    clearRerankCache();
    const rerank = await jevRerank(["summary A", "summary B"], { kernel });
    expect(rerank.reranked).toBe(false);
    expect(rerank.winnerIndex).toBe(0);

    const candidates = [
      { id: "a", intent: "first" },
      { id: "b", intent: "second" },
      { id: "c", intent: "third" },
    ];
    const routed = await jevPreRouter(candidates as never, 2, { kernel });
    expect(routed.map((c) => (c as unknown as { id: string }).id)).toEqual(["a", "b"]);
  }, 120_000);

  it("the drill itself proves the endpoint was really dead", () => {
    const probe = spawnSync("python3", ["-c",
      `import socket,sys\ntry:\n socket.create_connection(("127.0.0.1",${PORT}),timeout=0.5).close(); print("up")\nexcept OSError:\n print("down")`],
      { encoding: "utf8" });
    expect((probe.stdout ?? "").trim()).toBe("down");
  }, 30_000);
});

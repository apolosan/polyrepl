// RF-NAMING-01/02 + RF-FACTORY-01: the session class must carry the name of what it
// actually is (backend-agnostic) and the canonical factory must honor the injected
// backend seam. Both were broken before 2026-10-21:
//   * the class carried a Lua-only name while serving lua/python/js through the
//     `InterpreterBackend` seam (`src/repl/session.ts`);
//   * the canonical factory built the session WITHOUT `opts.backend`, so any caller
//     of it silently got LuaBackend — the reason
//     `tests/integration/session-cold-start.test.ts` "Python cold start" never ran Python;
//   * the reported interpreter version lived in a Lua-only field, printed later as `node=`
//     / `py=` in [ENV] while keeping that misleading name.
// These are requirement-level sentinels: they fail if the misleading names come back.
// The legacy identifiers are assembled at runtime on purpose — this file must not
// contain them literally, or the RF-NAMING-01.3 source sweep would flag itself.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as sessionModule from "../../src/repl/session.js";
import { ReplSession } from "../../src/repl/session.js";
import { LuaBackend } from "../../src/repl/backend-lua.js";
import { PythonBackend } from "../../src/repl/backend-python.js";
import { JsBackend } from "../../src/repl/backend-js.js";
import type { BackendDiscovery, InterpreterBackend } from "../../src/repl/backend.js";

const roots: string[] = [];
function newRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-naming-"));
  roots.push(root);
  return root;
}
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  }
});

/** Probe backend: records the discovery call and fails before any process spawn. */
class ProbeBackend extends LuaBackend {
  readonly calls: Array<Parameters<InterpreterBackend["discover"]>[0]> = [];
  async discover(opts: Parameters<InterpreterBackend["discover"]>[0] = {}): Promise<BackendDiscovery> {
    this.calls.push(opts);
    throw new Error("injected-probe-backend");
  }
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.isFile() && full.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("RF-NAMING-01: one backend-agnostic session class, no Lua-specific name", () => {
  it("RF-NAMING-01.1: exports only the canonical class name", () => {
    const module = sessionModule as unknown as Record<string, unknown>;
    const legacyClass = "Lua" + "ReplSession";
    // The RF is the public name itself: one class, named for what it is.
    expect(ReplSession.name).toBe("ReplSession");
    expect(module.ReplSession).toBe(ReplSession);
    expect(module[legacyClass]).toBeUndefined();
    expect(Reflect.ownKeys(module)).not.toContain(legacyClass);
  });

  it("RF-NAMING-01.2: the injected backend survives construction for every pooled language", () => {
    const root = newRoot();
    const backends = [new LuaBackend(), new PythonBackend(), new JsBackend()] as const;
    for (const backend of backends) {
      const session = new ReplSession(root, backend);
      expect(session).toBeInstanceOf(ReplSession);
      expect(session.backend).toBe(backend);
      expect(session.backend.language).toBe(backend.language);
    }
  });

  it("RF-NAMING-01.3: no source file reintroduces the misleading class or version field", () => {
    const srcRoot = path.resolve(import.meta.dirname ?? __dirname, "../../src");
    const legacyClass = new RegExp("\\bLua" + "ReplSession\\b");
    const legacyField = new RegExp("\\blua" + "Version\\b");
    const offenders = sourceFiles(srcRoot).filter((file) => {
      const text = fs.readFileSync(file, "utf8");
      return legacyClass.test(text) || legacyField.test(text);
    });
    expect(offenders).toEqual([]);
  });

  it("RF-NAMING-02.1: the interpreter version is reported through runtimeVersion only", () => {
    const session = new ReplSession(newRoot());
    expect(session.runtimeVersion).toBe("");
    expect("runtimeVersion" in session).toBe(true);
    expect(("lua" + "Version") in session).toBe(false);
  });
});

describe("RF-FACTORY-01: ReplSession.start forwards the injected backend", () => {
  it("RF-FACTORY-01.1: start() resolves the INJECTED backend instead of Lua", async () => {
    const probe = new ProbeBackend();
    // Without forwarding, the factory builds a default LuaBackend: the probe is never
    // consulted and the rejection carries a Lua discovery/initialisation message.
    await expect(
      ReplSession.start({ projectRoot: newRoot(), backend: probe }),
    ).rejects.toThrow(/injected-probe-backend/);
    expect(probe.calls).toHaveLength(1);
  });

  it("RF-FACTORY-01.2: start() forwards the luaBin override to backend.discover", async () => {
    const overrideProbe = new ProbeBackend();
    await expect(
      ReplSession.start({ projectRoot: newRoot(), backend: overrideProbe, luaBin: "/opt/probe/lua" }),
    ).rejects.toThrow(/injected-probe-backend/);
    expect(overrideProbe.calls[0]?.overrideBin).toBe("/opt/probe/lua");

    const envProbe = new ProbeBackend();
    const loggedAt = process.env.LUAREPL_LUA;
    await expect(
      ReplSession.start({ projectRoot: newRoot(), backend: envProbe }),
    ).rejects.toThrow(/injected-probe-backend/);
    // No explicit override: the env var is the documented fallback (RF-08).
    expect(envProbe.calls[0]?.overrideBin).toBe(loggedAt);
  });
});

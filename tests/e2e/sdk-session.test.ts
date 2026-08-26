import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import luareplExtension from "../../src/index.js";

// E2E via SDK real do pi: extension carregada pelo DefaultResourceLoader.
// Registro ponta-a-ponta da TOOL `luarepl` (RF-01).
// RF-12 (builtins off) é invariante de USO: guard em tool.execute +
// session_start — coberto por unit/integration; aqui validamos registro.
describe("luareplExtension via createAgentSession (RF-01 ponta-a-ponta)", () => {
  let cwd: string;
  let agentDir: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "pi-e2e-luarepl-"));
    agentDir = join(cwd, "agent");
  });
  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  // @slow: carrega resource loader real do SDK (~centenas de ms)
  it("tool luarepl registrada e ativa após bindExtensions", async () => {
    const settingsManager = SettingsManager.inMemory();

    const loader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      extensionFactories: [luareplExtension],
    });
    await loader.reload();

    const { session } = await createAgentSession({
      cwd,
      agentDir,
      settingsManager,
      sessionManager: SessionManager.inMemory(),
      resourceLoader: loader,
      sessionStartEvent: { type: "session_start", reason: "new" } as never,
    });

    try {
      const allNames = session.getAllTools().map((t) => t.name);
      expect(allNames).toContain("luarepl");
      expect(session.getActiveToolNames()).toContain("luarepl");
    } finally {
      session.dispose?.();
    }
  }, 15_000);
});

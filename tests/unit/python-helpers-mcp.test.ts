// RF-97: pyrepl helpers.mcp reads .pi/mcp.json + dispatches JSON-RPC to a stdio MCP server.
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("RF-97: pyrepl helpers.mcp — discover servers + dispatch tools/list", () => {
  it("RF-97: helpers.mcp.servers() reads project .pi/mcp.json + returns the server list", () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rf97-mcp-"));
    fs.mkdirSync(path.join(projectRoot, ".pi"), { recursive: true });
    fs.writeFileSync(
      path.join(projectRoot, ".pi", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          code_review: { command: "echo", args: ["stub"] },
        },
      }),
    );
    const script = `
import sys
sys.path.insert(0, "/home/einar/Documentos/polyrepl/src/python")
from helpers import mcp
servers = mcp.servers("${projectRoot}");\nprint(sum(1 for s in servers if s["name"] == "code_review"))
`;
    const r = spawnSync("python3", ["-c", script], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(parseInt(r.stdout.trim())).toBeGreaterThanOrEqual(1);
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }, 30_000);

  it("RF-97: helpers.mcp.tools() on an unknown server returns [{error: ...}] (graceful)", () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rf97-mcp-"));
    const script = `
import sys
sys.path.insert(0, "/home/einar/Documentos/polyrepl/src/python")
from helpers import mcp
out = mcp.tools("nonexistent_server", "${projectRoot}")
print(out)
`;
    const r = spawnSync("python3", ["-c", script], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toMatch(/error/);
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }, 30_000);
});

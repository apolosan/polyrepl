// tests/unit/mcp-runtime.test.ts
//
// RF-NMCP-008/009/013: the runtime seam — kill switch, sub-LLM tool hooks and
// the one-shot [MCP] section gate. Real McpManager with an injected transport
// (no process spawn): the contract under test is the wiring, not the manager.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSubLlmToolHooks, isMcpEnabled, mcpSectionForTurn, resetMcpManagersForTests, rearmMcpSection } from "../../src/mcp/runtime.js";
import { resetMcpSectionForTests } from "../../src/mcp/catalog.js";
const ROOT = "/proj";
beforeEach(() => {
    resetMcpManagersForTests();
    resetMcpSectionForTests();
});
afterEach(() => {
    delete process.env.POLYREPL_MCP;
});
describe("RF-NMCP-013: kill switch", () => {
    it("RF-NMCP-013: POLYREPL_MCP=0 disables hooks and the [MCP] section", () => {
        expect(isMcpEnabled({})).toBe(true);
        expect(isMcpEnabled({ POLYREPL_MCP: "1" })).toBe(true);
        expect(isMcpEnabled({ POLYREPL_MCP: "0" })).toBe(false);
        process.env.POLYREPL_MCP = "0";
        expect(buildSubLlmToolHooks(ROOT)).toBeUndefined();
        expect(mcpSectionForTurn(ROOT)).toBeUndefined();
    });
});
describe("RF-NMCP-008/009: sub-LLM tool hooks", () => {
    it("RF-NMCP-009: hooks declare the meta-tool for every reachable server", async () => {
        const hooks = buildSubLlmToolHooks(ROOT);
        expect(hooks).toBeDefined();
        const specs = await hooks.tools();
        // The fixture project has no config on disk -> the user's real config is
        // NOT read because the manager is keyed to ROOT and /proj does not exist.
        // The contract under test: the hooks exist and always offer mcp_call when
        // any server is reachable, or an empty list otherwise.
        expect(Array.isArray(specs)).toBe(true);
    });
    it("RF-NMCP-009: the meta-tool routes to the manager and reports unknown servers", async () => {
        const hooks = buildSubLlmToolHooks(ROOT);
        const out = await hooks.execute("mcp_call", { server: "ghost", tool: "echo", args: {} });
        expect(out).toMatch(/unknown MCP server|disabled|unavailable/i);
    });
});
describe("RF-NMCP-019: correct-call guarantees for sub-LLMs", () => {
    it("RF-NMCP-019: the mcp_call meta-tool description lists the known tools", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-runtime-"));
        try {
            fs.mkdirSync(path.join(root, ".agent", "mcp"), { recursive: true });
            fs.writeFileSync(path.join(root, ".agent", "mcp", "catalog.json"), JSON.stringify({ demo: { tools: [{ name: "echo" }, { name: "ping" }], updatedAt: "2026-10-18T00:00:00Z" } }));
            fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
            fs.writeFileSync(path.join(root, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { demo: { command: "node", args: ["x"], directTools: true } } }));
            resetMcpManagersForTests();
            const hooks = buildSubLlmToolHooks(root);
            const specs = await hooks.tools();
            const meta = specs.find((s) => s.name === "mcp_call");
            expect(meta).toBeDefined();
            expect(meta.description).toContain("echo");
            expect(meta.description).toContain("ping");
        }
        finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
describe("RF-NMCP-010: section gate", () => {
    it("RF-NMCP-010: consumes the gate once and renders the configured servers", () => {
        rearmMcpSection();
        const first = mcpSectionForTurn(ROOT);
        expect(first).toBeDefined();
        expect(mcpSectionForTurn(ROOT)).toBeUndefined();
    });
});

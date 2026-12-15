// RF-CC-MCPCFG-01..05: the native MCP layer (`mcp.*` helpers inside scripts) sees the MCP
// servers configured for Claude Code as well as those configured for pi, in BOTH hosts, so a
// server set up in one agent is usable from polyrepl in the other. pi's own files keep the
// highest precedence; Claude Code sources are appended at the lowest precedence.
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { loadMcpConfig } from "../../../src/mcp/config.js";
const ROOT = "/proj";
const HOME = "/home/u";
const stdio = (cmd) => ({ command: cmd, args: [] });
function reader(files) {
    return (p) => (p in files ? (typeof files[p] === "string" ? files[p] : JSON.stringify(files[p])) : null);
}
const load = (files) => loadMcpConfig({ projectRoot: ROOT, home: HOME, readFile: reader(files), env: {} });
const byName = (r) => Object.fromEntries(r.servers.map((s) => [s.name, s]));
describe("RF-CC-MCPCFG: Claude Code MCP sources in the native MCP layer", () => {
    it("RF-CC-MCPCFG-01: a server in the project's .mcp.json (Claude Code project scope) is visible", () => {
        const r = load({ [path.join(ROOT, ".mcp.json")]: { mcpServers: { cc_proj: stdio("a") } } });
        expect(byName(r).cc_proj?.command).toBe("a");
    });
    it("RF-CC-MCPCFG-02: ~/.claude.json user servers and the project's local servers are visible; project-local beats user", () => {
        const r = load({
            [path.join(HOME, ".claude.json")]: {
                mcpServers: { cc_user: stdio("u"), shared: stdio("user-version") },
                projects: { [ROOT]: { mcpServers: { cc_local: stdio("l"), shared: stdio("local-version") } }, "/other": { mcpServers: { foreign: stdio("x") } } },
            },
        });
        const s = byName(r);
        expect(s.cc_user?.command).toBe("u");
        expect(s.cc_local?.command).toBe("l");
        expect(s.shared?.command).toBe("local-version");
        expect(s.foreign).toBeUndefined();
    });
    it("RF-CC-MCPCFG-03: pi's own configuration keeps precedence over every Claude Code source", () => {
        const r = load({
            [path.join(ROOT, ".pi", "mcp.json")]: { mcpServers: { same: stdio("pi") } },
            [path.join(ROOT, ".mcp.json")]: { mcpServers: { same: stdio("cc-project") } },
            [path.join(HOME, ".claude.json")]: { mcpServers: { same: stdio("cc-user") } },
        });
        expect(byName(r).same?.command).toBe("pi");
    });
    it("RF-CC-MCPCFG-04: a malformed ~/.claude.json is a warning, never an exception, and pi servers survive", () => {
        const r = load({ [path.join(HOME, ".claude.json")]: "{broken", [path.join(ROOT, ".pi", "mcp.json")]: { mcpServers: { ok: stdio("ok") } } });
        expect(byName(r).ok?.command).toBe("ok");
        expect(r.warnings.join("\n")).toMatch(/claude\.json/);
    });
    it("RF-CC-MCPCFG-05: the plugin's own polyrepl server is never re-imported into its own MCP layer", () => {
        const r = load({ [path.join(ROOT, ".mcp.json")]: { mcpServers: { polyrepl: stdio("node"), repl: { command: "node", args: ["/x/dist/claude/server-main.js"] } } } });
        expect(r.servers.find((s) => s.args.some((a) => a.endsWith("claude/server-main.js")))).toBeUndefined();
    });
});

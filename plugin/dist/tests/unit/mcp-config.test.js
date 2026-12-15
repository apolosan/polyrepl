// tests/unit/mcp-config.test.ts
//
// RF-NMCP-001..003 + RNF-NMCP-004: native MCP configuration chain.
// Five candidate files, project precedence over user files, pi-parity
// override-only entries, ${VAR} expansion restricted to env/headers (audit
// P-02), `remote` accepted as HTTP alias (audit P-07), `sse` rejected,
// auth-provider servers flagged instead of silently dropped (audit P-06).
//
// Pure unit tests: the file reader is injected, no disk I/O, no subprocess.
import { describe, expect, it } from "vitest";
import { loadMcpConfig, MCP_CONFIG_RELATIVE_PATHS } from "../../src/mcp/config.js";
function loader(files) {
    return (path) => files[path] ?? null;
}
const ROOT = "/proj";
const HOME = "/home/u";
const f = (rel) => `${ROOT}/.pi/${rel}`;
const uf = (rel) => `${HOME}/.pi/agent/${rel}`;
describe("RF-NMCP-001: config discovery and precedence", () => {
    it("RF-NMCP-001: reads the five candidate paths in documented order", () => {
        expect(MCP_CONFIG_RELATIVE_PATHS.project).toEqual(["mcp.json", ".mcp.json", "mcp-adapter.json"]);
        expect(MCP_CONFIG_RELATIVE_PATHS.user).toEqual(["mcp.json", "mcp-adapter.json"]);
    });
    it("RF-NMCP-001: earlier project file wins for the same server name", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: JSON.stringify({ mcpServers: { dup: { command: "a" } } }),
                [f(".mcp.json")]: JSON.stringify({ mcpServers: { dup: { command: "b" } } }),
            }),
        });
        expect(servers.find((s) => s.name === "dup")?.command).toBe("a");
    });
    it("RF-NMCP-001: project file wins over user file", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [uf("mcp.json")]: JSON.stringify({ mcpServers: { x: { command: "user" } } }),
                [f(".mcp.json")]: JSON.stringify({ mcpServers: { x: { command: "proj" } } }),
            }),
        });
        expect(servers.find((s) => s.name === "x")?.command).toBe("proj");
    });
    it("RF-NMCP-001: missing files are ignored; malformed JSON is skipped with a warning", () => {
        const { servers, warnings } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: "{ not json",
                [uf("mcp.json")]: JSON.stringify({ mcpServers: { ok: { command: "c" } } }),
            }),
        });
        expect(servers.map((s) => s.name)).toEqual(["ok"]);
        expect(warnings.some((w) => w.includes("mcp.json"))).toBe(true);
    });
});
describe("RF-NMCP-002: entry normalization", () => {
    it("RF-NMCP-002: stdio entry keeps command/args/env/cwd and timeout seconds->ms", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: JSON.stringify({
                    mcpServers: {
                        s: { command: "node", args: ["srv.js"], env: { K: "v" }, cwd: "sub", timeout: 5 },
                    },
                }),
            }),
        });
        const s = servers[0];
        expect(s.transport).toBe("stdio");
        expect(s.args).toEqual(["srv.js"]);
        expect(s.env).toEqual({ K: "v" });
        expect(s.cwd).toBe(`${ROOT}/sub`);
        expect(s.timeoutMs).toBe(5000);
    });
    it("RF-NMCP-002: url selects HTTP; `remote` is accepted as an HTTP alias (audit P-07)", () => {
        const { servers, warnings } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: JSON.stringify({
                    mcpServers: {
                        a: { url: "https://x.example/mcp" },
                        b: { type: "remote", url: "https://y.example/mcp" },
                        c: { type: "streamable-http", url: "https://z.example/mcp" },
                    },
                }),
            }),
        });
        expect(servers.map((s) => s.transport)).toEqual(["http", "http", "http"]);
        expect(warnings).toEqual([]);
    });
    it("RF-NMCP-002: sse is rejected with a warning and never becomes a server", () => {
        const { servers, warnings } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: JSON.stringify({ mcpServers: { legacy: { type: "sse", url: "https://s.example/sse" } } }),
            }),
        });
        expect(servers).toEqual([]);
        expect(warnings.some((w) => w.includes("sse"))).toBe(true);
    });
    it("RF-NMCP-002: enabled:false is preserved as a disabled server", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({ [f("mcp.json")]: JSON.stringify({ mcpServers: { off: { command: "x", enabled: false } } }) }),
        });
        expect(servers[0]?.enabled).toBe(false);
    });
    it("RF-NMCP-002: override-only entry mutates the lower definition (pi parity)", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [uf("mcp.json")]: JSON.stringify({ mcpServers: { srv: { command: "node", args: ["a"], directTools: true } } }),
                [f("mcp.json")]: JSON.stringify({ mcpServers: { srv: { enabled: false, directTools: false } } }),
            }),
        });
        const s = servers[0];
        expect(s.command).toBe("node"); // connection kept from the lower file
        expect(s.enabled).toBe(false); // overridden by the project entry
        expect(s.directTools).toBe(false);
    });
    it("RF-NMCP-002: hidden exposure is marked and never declared", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({ [f("mcp.json")]: JSON.stringify({ mcpServers: { h: { command: "x", exposure: "hidden" } } }) }),
        });
        expect(servers[0]?.hidden).toBe(true);
    });
    it("RF-NMCP-002: default timeout is 60s (pi parity)", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({ [f("mcp.json")]: JSON.stringify({ mcpServers: { d: { command: "x" } } }) }),
        });
        expect(servers[0]?.timeoutMs).toBe(60_000);
    });
});
describe("RF-NMCP-003: variable expansion policy", () => {
    it("RF-NMCP-003: ${VAR} expands in env and headers", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: JSON.stringify({
                    mcpServers: {
                        s: { command: "x", env: { A: "${MCP_A}" }, url: "https://h.example/mcp", headers: { Authorization: "Bearer ${MCP_T}" } },
                    },
                }),
            }),
            env: { MCP_A: "alpha", MCP_T: "tok" },
        });
        expect(servers[0]?.env.A).toBe("alpha");
        expect(servers[0]?.headers.Authorization).toBe("Bearer tok");
    });
    it("RF-NMCP-003: args/command/cwd are NOT expanded (audit P-02)", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: JSON.stringify({ mcpServers: { s: { command: "run", args: ["${MCP_A}"] } } }),
            }),
            env: { MCP_A: "alpha" },
        });
        expect(servers[0]?.args).toEqual(["${MCP_A}"]);
    });
    it("RF-NMCP-003: missing variable stays literal and warns; !command is never executed", () => {
        const { servers, warnings } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: JSON.stringify({
                    mcpServers: { s: { command: "x", env: { A: "${MISSING_VAR}", B: "!echo secret" } } },
                }),
            }),
            env: {},
        });
        expect(servers[0]?.env.A).toBe("${MISSING_VAR}");
        expect(servers[0]?.env.B).toBe("!echo secret");
        expect(warnings.some((w) => w.includes("MISSING_VAR"))).toBe(true);
        expect(warnings.some((w) => w.includes("!command"))).toBe(true);
    });
});
describe("RF-NMCP-006 (audit P-06): auth-provider servers are flagged, not dropped", () => {
    it("RF-NMCP-006: auth/oauth entries set needsAuth and stay listed", () => {
        const { servers } = loadMcpConfig({
            projectRoot: ROOT,
            home: HOME,
            readFile: loader({
                [f("mcp.json")]: JSON.stringify({
                    mcpServers: {
                        radius: { url: "https://r.example/mcp", auth: { provider: "radius" } },
                        oauth: { url: "https://o.example/mcp", oauth: { clientId: "x" } },
                    },
                }),
            }),
        });
        expect(servers.map((s) => s.needsAuth)).toEqual([true, true]);
        expect(servers.map((s) => s.name).sort()).toEqual(["oauth", "radius"]);
    });
});

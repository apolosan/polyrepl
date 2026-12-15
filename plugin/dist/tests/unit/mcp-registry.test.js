// tests/unit/mcp-registry.test.ts
//
// RF-NMCP-007 (pi-parity tool naming) + RF-NMCP-009 (declared-tool policy):
// normalized names, collision hashing, exposure mapping and the declared cap.
import { describe, expect, it } from "vitest";
import { buildToolIndex, declaredToolsFor, normalizeToolName, DEFAULT_MAX_DECLARED_TOOLS, } from "../../src/mcp/registry.js";
function server(over) {
    return {
        transport: "stdio",
        command: "x",
        args: [],
        env: {},
        cwd: null,
        url: null,
        headers: {},
        timeoutMs: 60_000,
        directTools: false,
        enabled: true,
        hidden: false,
        needsAuth: false,
        source: "/proj/.pi/mcp.json",
        ...over,
    };
}
const tools = (names) => names.map((n) => ({ name: n, description: `does ${n}`, inputSchema: { type: "object" } }));
describe("RF-NMCP-007: pi-parity tool naming", () => {
    it("RF-NMCP-007: replaces every non [A-Za-z0-9_] character", () => {
        expect(normalizeToolName("my-server", "do.thing/now")).toBe("mcp__my_server__do_thing_now");
    });
    it("RF-NMCP-007: colliding normalized names get a stable hash suffix", () => {
        const index = buildToolIndex([server({ name: "a-b" }), server({ name: "a_b" })], new Map([
            ["a-b", tools(["t"])],
            ["a_b", tools(["t"])],
        ]));
        const names = [...index.keys()].sort();
        expect(names[0]).toBe("mcp__a_b__t");
        expect(names[1]).toMatch(/^mcp__a_b__t_[0-9a-f]{4}$/);
        // stable across rebuilds
        const again = buildToolIndex([server({ name: "a-b" }), server({ name: "a_b" })], new Map([
            ["a-b", tools(["t"])],
            ["a_b", tools(["t"])],
        ]));
        expect([...again.keys()].sort()).toEqual(names);
    });
    it("RF-NMCP-007: index maps normalized names back to server+tool", () => {
        const index = buildToolIndex([server({ name: "srv" })], new Map([["srv", tools(["echo"])]]));
        expect(index.get("mcp__srv__echo")).toEqual({ server: "srv", tool: "echo" });
    });
});
describe("RF-NMCP-009: declared-tool policy", () => {
    it("RF-NMCP-009: only enabled, non-hidden, non-auth direct servers are declared", () => {
        const servers = [
            server({ name: "direct", directTools: true }),
            server({ name: "codemode" }),
            server({ name: "off", directTools: true, enabled: false }),
            server({ name: "hidden", directTools: true, hidden: true }),
            server({ name: "auth", directTools: true, needsAuth: true }),
        ];
        const byServer = new Map(servers.map((s) => [s.name, tools(["t"])]));
        const declared = declaredToolsFor(servers, byServer, DEFAULT_MAX_DECLARED_TOOLS);
        expect(declared.map((d) => d.server)).toEqual(["direct"]);
        expect(declared[0]?.name).toBe("mcp__direct__t");
        expect(declared[0]?.description).toContain("does t");
    });
    it("RF-NMCP-009: the declared cap truncates deterministically (sorted by name)", () => {
        const servers = [server({ name: "s", directTools: true })];
        const byServer = new Map([["s", tools(["b", "a", "c"])]]);
        const declared = declaredToolsFor(servers, byServer, 2);
        expect(declared.map((d) => d.tool)).toEqual(["a", "b"]);
    });
    it("RF-NMCP-009: parameters come from the server inputSchema", () => {
        const servers = [server({ name: "s", directTools: true })];
        const byServer = new Map([
            ["s", [{ name: "t", description: "d", inputSchema: { type: "object", properties: { x: { type: "string" } } } }]],
        ]);
        const declared = declaredToolsFor(servers, byServer, 10);
        expect(declared[0]?.parameters).toMatchObject({ type: "object" });
    });
});

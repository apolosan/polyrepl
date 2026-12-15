// tests/unit/mcp-catalog.test.ts
//
// RF-NMCP-010: one-shot [MCP] envelope section — gate semantics (mirrors the
// RF-67 [HELPERS] gate) and content rendering (servers, transports, states).
import { beforeEach, describe, expect, it } from "vitest";
import { consumeMcpSection, renderMcpSection, setMcpSectionVisible, resetMcpSectionForTests, } from "../../src/mcp/catalog.js";
function status(over) {
    return {
        transport: "stdio",
        enabled: true,
        hidden: false,
        needsAuth: false,
        directTools: false,
        connected: false,
        toolCount: 0,
        source: "/proj/.pi/mcp.json",
        ...over,
    };
}
beforeEach(() => resetMcpSectionForTests());
describe("RF-NMCP-010: one-shot gate", () => {
    it("RF-NMCP-010: armed by default, consumed exactly once", () => {
        expect(consumeMcpSection()).toBe(true);
        expect(consumeMcpSection()).toBe(false);
    });
    it("RF-NMCP-010: re-armed by setMcpSectionVisible(true)", () => {
        expect(consumeMcpSection()).toBe(true);
        setMcpSectionVisible(true);
        expect(consumeMcpSection()).toBe(true);
    });
});
describe("RF-NMCP-010: section rendering", () => {
    it("RF-NMCP-010/RF-NMCP-019: the section names the tools and teaches the call protocol", () => {
        const tools = new Map([["fake", ["echo", "boom"]]]);
        const text = renderMcpSection([status({ name: "fake", connected: true, toolCount: 2, directTools: true })], "en-us", tools);
        expect(text).toContain("echo");
        expect(text).toContain("boom");
        expect(text).toContain("mcp.tools(");
        expect(text).toContain("mcp.call(server, tool, args)");
    });
    it("RF-NMCP-019: long tool lists are truncated with an ellipsis (envelope budget)", () => {
        const many = Array.from({ length: 20 }, (_, i) => `tool_${i}`);
        const text = renderMcpSection([status({ name: "big", toolCount: 20 })], "en-us", new Map([["big", many]]));
        expect(text).toContain("tool_0");
        expect(text).toContain("…");
        expect(text).not.toContain("tool_19");
    });
    it("RF-NMCP-010: lists enabled servers with transport, tools and state", () => {
        const text = renderMcpSection([
            status({ name: "fake", connected: true, toolCount: 3, directTools: true }),
            status({ name: "remote", transport: "http", needsAuth: true }),
            status({ name: "off", enabled: false }),
            status({ name: "secret", hidden: true }),
        ]);
        expect(text).toContain("mcp.call(server, tool, args)");
        expect(text).toMatch(/fake.*stdio.*tools=3/);
        expect(text).toMatch(/remote.*needs-auth/);
        expect(text).toMatch(/off.*off/);
        expect(text).not.toContain("secret");
    });
    it("RF-NMCP-010: an empty configuration renders a single explanatory line", () => {
        const text = renderMcpSection([]);
        expect(text).toContain("no MCP servers configured");
    });
    it("RF-NMCP-010: locale changes the header line (pt-br)", () => {
        const en = renderMcpSection([status({ name: "s" })], "en-us");
        const pt = renderMcpSection([status({ name: "s" })], "pt-br");
        expect(en).not.toBe(pt);
        expect(en.toLowerCase()).toContain("server");
    });
});

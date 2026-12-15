// RF-CC-CTL-01: a control socket that cannot listen is reported, never an uncaught 'error' event that
// kills the long-lived polyrepl MCP server (the hooks fall back in-process when no server answers).
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestControl, serveControl } from "../../../src/claude/control.js";
afterEach(() => vi.restoreAllMocks());
describe("RF-CC-CTL-01 control socket listen failure", () => {
    it("RF-CC-CTL-01: listening under a missing directory logs the failure and keeps the process alive", async () => {
        const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const sock = path.join(os.tmpdir(), `polyrepl-no-such-dir-${process.pid}`, "x.sock");
        const server = serveControl(sock, async () => "never");
        await new Promise((r) => setTimeout(r, 100));
        expect(server.listening).toBe(false);
        expect(errSpy.mock.calls.some((c) => String(c[0]).includes("control socket"))).toBe(true);
        expect(await requestControl(sock, { op: "wake", timeoutMs: 1 }, 200)).toBeNull();
    });
    it("RF-CC-CTL-01: a healthy socket still answers one NDJSON request", async () => {
        const sock = path.join(os.tmpdir(), `polyrepl-ctl-ok-${process.pid}.sock`);
        const server = serveControl(sock, async (req) => ({ echoed: req.op }));
        await new Promise((r) => server.once("listening", r));
        expect(await requestControl(sock, { op: "wake", timeoutMs: 1 }, 2000)).toEqual({ ok: true, result: { echoed: "wake" } });
        server.close();
    });
});

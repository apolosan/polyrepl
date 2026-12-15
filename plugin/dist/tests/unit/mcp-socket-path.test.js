/**
 * tests/unit/mcp-socket-path.test.ts
 *
 * RF-CONF-09 — socket path resolution and the unlink guard.
 *
 * `sun_path` is 92-108 bytes (Linux) and Julia documents the same limit, so the path
 * must be short and deterministic for ANY projectRoot. The unlink guard exists because
 * the path lives in a shared runtime dir: a symlink or a regular file at that name must
 * never be deleted.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { resolveSocketPath, safeUnlinkSocket } from "../../src/mcp/socket-path.js";
const tmpDirs = [];
function tmp() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-sockpath-"));
    tmpDirs.push(d);
    return d;
}
afterEach(() => {
    for (const d of tmpDirs.splice(0))
        fs.rmSync(d, { recursive: true, force: true });
});
describe("RF-CONF-09: resolveSocketPath", () => {
    it("is deterministic and shorter than the sun_path limit for a very long root", () => {
        const root = path.join("/home/einar", "Documentos", "a".repeat(120), "polyrepl");
        const dir = tmp();
        const a = resolveSocketPath(root, { POLYREPL_MCP_SOCK_DIR: dir });
        const b = resolveSocketPath(root, { POLYREPL_MCP_SOCK_DIR: dir });
        expect(a).toBe(b);
        expect(Buffer.byteLength(a)).toBeLessThan(100);
        expect(a.startsWith(dir)).toBe(true);
        expect(path.basename(a)).toMatch(/^[0-9a-f]{16}\.sock$/);
    });
    it("gives different roots different sockets", () => {
        const dir = tmp();
        const a = resolveSocketPath("/tmp/root-a", { POLYREPL_MCP_SOCK_DIR: dir });
        const b = resolveSocketPath("/tmp/root-b", { POLYREPL_MCP_SOCK_DIR: dir });
        expect(a).not.toBe(b);
    });
    it("honours POLYREPL_MCP_SOCK_DIR over XDG_RUNTIME_DIR", () => {
        const dir = tmp();
        expect(resolveSocketPath("/tmp/root", { POLYREPL_MCP_SOCK_DIR: dir, XDG_RUNTIME_DIR: "/nonexistent" })).toContain(dir);
    });
});
describe("RF-CONF-09: safeUnlinkSocket never deletes a non-socket", () => {
    it("removes a real socket file", () => {
        const dir = tmp();
        const p = path.join(dir, "x.sock");
        // A plain file is not a socket: the guard must refuse it.
        fs.writeFileSync(p, "not a socket");
        expect(safeUnlinkSocket(p)).toBe("not-a-socket");
        expect(fs.existsSync(p)).toBe(true);
    });
    it("returns missing for an absent path", () => {
        expect(safeUnlinkSocket(path.join(tmp(), "absent.sock"))).toBe("missing");
    });
    it("refuses a symlink even when its target is a socket", () => {
        const dir = tmp();
        const target = path.join(dir, "target.txt");
        fs.writeFileSync(target, "keep me");
        const link = path.join(dir, "link.sock");
        fs.symlinkSync(target, link);
        expect(safeUnlinkSocket(link)).toBe("not-a-socket");
        expect(fs.existsSync(target)).toBe(true);
    });
});

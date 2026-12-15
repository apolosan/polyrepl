import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// RF-35: filesystem helper pack against a real tmpdir. No mocks of the layer under test.
// @slow: real lua subprocess per test (~30-80ms) — legitimate subprocess integration case.
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hfs-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 5000 });
const q = (s) => JSON.stringify(s);
describe("fs pack (RF-35)", () => {
    it("RF-35: mkdir_p + write_file + read_file roundtrip through nested dirs", async () => {
        const target = path.join(root, "sub/dir/note.md");
        const r = await run(`local ok, e1 = fs.mkdir_p(${q(path.join(root, "sub/dir"))})\n` +
            `local ok2, e2 = fs.write_file(${q(target)}, "hello\\nworld\\n")\n` +
            `local body, e3 = fs.read_file(${q(target)})\n` +
            `return tostring(ok == true and ok2 == true and body == "hello\\nworld\\n"), tostring(e1 or e2 or e3)`);
        expect(r.ok && r.returns).toEqual(["true", "nil"]);
    });
    it("RF-35: append_file appends; exists/is_file/is_dir agree with the real fs", async () => {
        const target = path.join(root, "a.txt");
        const r = await run(`fs.write_file(${q(target)}, "one\\n")\n` +
            `fs.append_file(${q(target)}, "two\\n")\n` +
            `local body = fs.read_file(${q(target)})\n` +
            `return tostring(body == "one\\ntwo\\n"),\n` +
            `       tostring(fs.exists(${q(target)}) and fs.is_file(${q(target)})),\n` +
            `       tostring(fs.is_dir(${q(root)}) and not fs.is_file(${q(root)}))`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true"]);
    });
    it("RF-35: read_file head/tail slice large files without dumping the body", async () => {
        const target = path.join(root, "big.txt");
        fs.writeFileSync(target, Array.from({ length: 100 }, (_, i) => `line${i}`).join("\n"));
        const r = await run(`local head = fs.read_file(${q(target)}, { head = 3 })\n` +
            `local tail = fs.read_file(${q(target)}, { tail = 2 })\n` +
            `return tostring(head == "line0\\nline1\\nline2"), tostring(tail == "line98\\nline99")`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-35: ls and find(glob) reflect the directory contents", async () => {
        fs.writeFileSync(path.join(root, "x.md"), "x");
        fs.writeFileSync(path.join(root, "y.txt"), "y");
        fs.mkdirSync(path.join(root, "nested"));
        fs.writeFileSync(path.join(root, "nested", "z.md"), "z");
        const r = await run(`local entries = fs.ls(${q(root)})\n` +
            `local found = fs.find(${q(root)}, "%.md$")\n` +
            `local lsJoined = table.concat(entries, ",")\n` +
            `local findJoined = table.concat(found, ",")\n` +
            `return tostring(lsJoined:find("x%.md") ~= nil and lsJoined:find("nested") ~= nil),\n` +
            `       tostring(findJoined:find("x%.md") ~= nil and findJoined:find("z%.md") ~= nil and not findJoined:find("y%.txt"))`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-35: stat reports the real size; count_lines counts newlines correctly", async () => {
        const target = path.join(root, "s.txt");
        fs.writeFileSync(target, "a\nb\nc\n");
        const r = await run(`local st = fs.stat(${q(target)})\n` +
            `local n = fs.count_lines(${q(target)})\n` +
            `return tostring(st ~= nil and st.size == 6), tostring(n == 3)`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-35: reading a missing file returns (nil, err) and the session stays alive", async () => {
        const r = await run(`local v, err = fs.read_file(${q(path.join(root, "absent.txt"))})\n` +
            `return tostring(v == nil), tostring(type(err) == "string")`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
        const alive = await run('return "alive"');
        expect(alive.ok && alive.returns).toEqual(["alive"]);
    });
    it("RF-35: fs.rm refuses paths outside the project root (security guard)", async () => {
        const r = await run(`local v, err = fs.rm("/etc/hostname")\n` +
            `return tostring(v == nil), tostring(err ~= nil and err:find("project root") ~= nil)`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
});

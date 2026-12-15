import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// RF-38: web pack. fetch runs against a LOCAL http server (no external network);
// search parsing is validated against a recorded DuckDuckGo lite fixture.
// @slow: real lua subprocess + local http server — legitimate integration case.
let root;
let session = null;
let server;
let port = 0;
beforeAll(async () => {
    server = http.createServer((req, res) => {
        if (req.url === "/hello") {
            res.writeHead(200, { "content-type": "text/plain" });
            res.end("hello-from-local-server");
        }
        else {
            res.writeHead(404, { "content-type": "text/plain" });
            res.end("not here");
        }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
});
afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
});
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hweb-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 15000 });
describe("web pack (RF-38)", () => {
    it("RF-38: web.fetch returns body and status for a 200 response", async () => {
        const r = await run(`local body, err = web.fetch("http://127.0.0.1:${port}/hello")\n` +
            `return tostring(err == nil and body ~= nil and body:find("hello%-from%-local%-server") ~= nil)`);
        expect(r.ok && r.returns).toEqual(["true"]);
    });
    it("RF-38: web.fetch reports non-2xx status as err mentioning the status", async () => {
        const r = await run(`local body, err = web.fetch("http://127.0.0.1:${port}/missing")\n` +
            `return tostring(err ~= nil and err:find("404") ~= nil)`);
        expect(r.ok && r.returns).toEqual(["true"]);
    });
    it("RF-38: web._parse_ddg extracts title and decoded URL from a DuckDuckGo lite page", async () => {
        const fixture = [
            '<html><body><table>',
            '<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpage%3Fa%3D1&amp;rut=abc">Example Page Title</a>',
            '<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fother.org%2Fdoc&amp;rut=def">Other Doc</a>',
            "</table></body></html>",
        ].join("\n");
        fs.writeFileSync(path.join(root, "ddg.html"), fixture);
        const r = await run(`local html = fs.read_file(${JSON.stringify(path.join(root, "ddg.html"))})\n` +
            `local results = web._parse_ddg(html)\n` +
            `return tostring(#results),\n` +
            `       tostring(results[1].title),\n` +
            `       tostring(results[1].url),\n` +
            `       tostring(results[2].url)`);
        expect(r.ok && r.returns).toEqual([
            "2",
            "Example Page Title",
            "https://example.com/page?a=1",
            "https://other.org/doc",
        ]);
    });
});

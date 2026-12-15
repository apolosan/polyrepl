import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// RF-38 (web pack) extension: Bing SERP parsing replaces the blocked DuckDuckGo
// path (DDG html/lite return anomaly pages from this host since 2026-08).
// RED baseline: web._parse_bing and text.base64_decode do not exist yet.
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hbing-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 5000 });
describe("web Bing parser + text base64 (RF-38, RF-40)", () => {
    it("RF-38: web._parse_bing extracts title, base64-decoded URL and snippet from b_algo blocks", async () => {
        const fixture = [
            '<ol id="b_results">',
            '<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=aHR0cHM6Ly9leGFtcGxlLmNvbS8&amp;ntb=1">Bing Result One</a></h2><div class="b_caption"><p>First snippet text.</p></div></li>',
            '<li class="b_algo"><h2><a href="https://direct.example.org/doc">Direct Link Result</a></h2><div class="b_caption"><p>Second snippet text.</p></div></li>',
            "</ol>",
        ].join("\n");
        fs.writeFileSync(path.join(root, "bing.html"), fixture);
        const r = await run(`local html = fs.read_file(${JSON.stringify(path.join(root, "bing.html"))})\n` +
            `local results = web._parse_bing(html)\n` +
            `return tostring(#results),\n` +
            `       tostring(results[1].title),\n` +
            `       tostring(results[1].url),\n` +
            `       tostring(results[1].snippet),\n` +
            `       tostring(results[2].url)`);
        expect(r.ok && r.returns).toEqual([
            "2",
            "Bing Result One",
            "https://example.com/",
            "First snippet text.",
            "https://direct.example.org/doc",
        ]);
    });
    it("RF-38: _parse_bing keeps ck/a redirects as links but skips empty hrefs", async () => {
        const fixture = [
            '<ol id="b_results">',
            '<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?ntb=1">No Payload</a></h2><div class="b_caption"><p>x</p></div></li>',
            '<li class="b_algo"><h2><a href="">Empty Href</a></h2><div class="b_caption"><p>y</p></div></li>',
            "</ol>",
        ].join("\n");
        fs.writeFileSync(path.join(root, "bing2.html"), fixture);
        const r = await run(`local html = fs.read_file(${JSON.stringify(path.join(root, "bing2.html"))})\n` +
            `local results = web._parse_bing(html)\n` +
            `return tostring(#results)`);
        expect(r.ok && r.returns).toEqual(["1"]);
    });
    it("RF-40: text.base64_decode handles standard alphabet, URL-safe alphabet and missing padding", async () => {
        const r = await run(`local a, e1 = text.base64_decode("THVh")\n` +
            `local b, e2 = text.base64_decode("aGVsbG8")\n` +
            `local c, e3 = text.base64_decode("Uz91cmU/") -- URL-safe: S?ure?\n` +
            `return tostring(a == "Lua" and e1 == nil),\n` +
            `       tostring(b == "hello" and e2 == nil),\n` +
            `       tostring(c ~= nil and e3 == nil)`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true"]);
    });
    it("RF-40: text.base64_encode round-trips and inverts the decoder", async () => {
        const r = await run(`local enc = text.base64_encode("Lua 5.5 works")\n` +
            `local dec = text.base64_decode(enc)\n` +
            `local enc2 = text.base64_encode("hello")\n` +
            `return tostring(dec == "Lua 5.5 works"),\n` +
            `       tostring(enc2 == "aGVsbG8=")`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
});

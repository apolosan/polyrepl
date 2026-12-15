import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// RF-38 extension: web.report composes search + page fetch into one structured
// markdown document. The pure parts (_html_to_text, _md_assemble) are fixture-tested;
// the network composition is verified live in-session.
// RED baseline: web._html_to_text / web._md_assemble / web.report do not exist yet.
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hreport-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 5000 });
describe("web report pipeline (RF-38)", () => {
    it("RF-38: web._html_to_text extracts title, description, headings, paragraphs and links", async () => {
        const fixture = [
            "<html><head><title>Doc Title</title>",
            '<meta name="description" content="A meta description.">',
            "</head><body>",
            "<h1>Main Heading</h1><h2>Sub Heading</h2>",
            "<p>First paragraph with &amp; entity.</p><p>Second paragraph.</p>",
            '<a href="https://a.example/x">Link A</a><a href="/relative">Rel</a>',
            "</body></html>",
        ].join("\n");
        fs.writeFileSync(path.join(root, "page.html"), fixture);
        const r = await run(`local html = fs.read_file(${JSON.stringify(path.join(root, "page.html"))})\n` +
            `local p = web._html_to_text(html)\n` +
            `return tostring(p.title),\n` +
            `       tostring(p.description),\n` +
            `       tostring(#p.headings),\n` +
            `       tostring(#p.paragraphs),\n` +
            `       tostring(p.paragraphs[1]),\n` +
            `       tostring(#p.links)`);
        expect(r.ok && r.returns).toEqual([
            "Doc Title",
            "A meta description.",
            "2",
            "2",
            "First paragraph with & entity.",
            "1",
        ]);
    });
    it("RF-38: web._md_assemble builds a structured markdown document from parts", async () => {
        const partsLua = `return {
  results = {
    { title = "Result One", url = "https://one.example/", snippet = "Snippet one." },
    { title = "Result Two", url = "https://two.example/", snippet = "Snippet two." },
  },
  pages = {
    {
      url = "https://one.example/",
      title = "Page One Title",
      description = "Page one description.",
      headings = { [2] = "Section A", [3] = "Subsection B" },
      paragraphs = { [1] = "Excerpt from page one." },
      links = { [1] = { text = "External Link", url = "https://ext.example/doc" } },
    },
  },
}`;
        fs.writeFileSync(path.join(root, "parts.lua"), partsLua);
        const r = await run(`local parts = dofile(${JSON.stringify(path.join(root, "parts.lua"))})\n` +
            `local md = web._md_assemble("test query", parts.results, parts.pages)\n` +
            `return tostring(md:find("# test query", 1, true) ~= nil),\n` +
            `       tostring(md:find("## Search Results", 1, true) ~= nil),\n` +
            `       tostring(md:find("https://ext.example/doc", 1, true) ~= nil),\n` +
            `       tostring(md:find("Page One Title", 1, true) ~= nil)`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true", "true"]);
    });
});

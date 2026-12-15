// RF-JSH-11: web, webextract, feeds, dates and validate packs.
// HTTP assertions run against a LOCAL server — no external network dependency.
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { createServer } from "node:http";
import { withBridge } from "../helpers/js-bridge-harness";
let server;
let base = "";
beforeAll(async () => {
    server = createServer((req, res) => {
        if (req.url === "/json") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ ok: true, n: 3 }));
            return;
        }
        if (req.url === "/text") {
            res.writeHead(200, { "content-type": "text/plain" });
            res.end("hello-world");
            return;
        }
        if (req.url === "/big") {
            res.writeHead(200, { "content-type": "text/plain" });
            res.end("x".repeat(5000));
            return;
        }
        if (req.url === "/slow") {
            res.writeHead(200);
            return;
        }
        res.writeHead(404);
        res.end("nope");
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    base = "http://127.0.0.1:" + (typeof addr === "object" && addr ? addr.port : 0);
});
afterAll(async () => { await new Promise((r) => server.close(() => r())); });
async function turn(code) {
    return withBridge(async (b) => {
        const r = await b.send(code);
        let value;
        try {
            value = JSON.parse(r.payload);
        }
        catch {
            value = undefined;
        }
        return { kind: r.kind, value };
    });
}
describe("RF-JSH-11a: web pack against a local server", () => {
    it("RF-JSH-11.1: web.get returns status, content-type and body", async () => {
        const code = `const res = await helpers.web.get({ url: "${base}/json", timeout_ms: 5000 }); JSON.stringify([res.status, res.headers["content-type"].includes("json"), res.body.includes("true")])`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([200, true, true]);
    });
    it("RF-JSH-11.2: web.json parses JSON and web.text returns plain text", async () => {
        const code = `const j = await helpers.web.json({ url: "${base}/json", timeout_ms: 5000 }); const t = await helpers.web.text({ url: "${base}/text", timeout_ms: 5000 }); JSON.stringify([j.body.ok, j.body.n, t.body])`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, 3, "hello-world"]);
    });
    it("RF-JSH-11.3: web.get reports a timeout on a stalled server (RNF-JSH-04)", async () => {
        const code = `const res = await helpers.web.get({ url: "${base}/slow", timeout_ms: 400 }); JSON.stringify([res.timed_out, res.status, /timeout/.test(String(res.error))])`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, 0, true]);
    });
    it("RF-JSH-11.4: web.get bounds the body to max_bytes (RNF-JSH-03)", async () => {
        const code = `const res = await helpers.web.get({ url: "${base}/big", timeout_ms: 5000, max_bytes: 100 }); JSON.stringify([res.truncated, res.body.length < 200, res.bytes >= 5000])`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, true, true]);
    });
    it("RF-JSH-11.5: web.status reports 404 as a number, without throwing", async () => {
        const code = `const s = await helpers.web.status({ url: "${base}/missing", timeout_ms: 5000 }); JSON.stringify(s)`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toBe(404);
    });
});
describe("RF-JSH-11b: webextract pack", () => {
    const HTML = "<html><head><title>Doc Title</title><meta name=\"description\" content=\"meta desc\"></head><body><script>var leak = 1;</script><nav>menu</nav><article><p>First paragraph about widgets.</p><a href=\"/rel\">rel</a><a href=\"https://example.org/abs\">abs</a></article></body></html>";
    it("RF-JSH-11.6: webextract.text keeps prose and drops script/style", async () => {
        const code = `JSON.stringify(helpers.webextract.text(${JSON.stringify(HTML)}))`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        const out = r.value;
        expect(out.title).toBe("Doc Title");
        expect(out.text).toContain("First paragraph about widgets.");
        expect(out.text).not.toContain("var leak");
    });
    it("RF-JSH-11.7: webextract.links resolves relative hrefs against a base URL", async () => {
        const code = `JSON.stringify(helpers.webextract.links({ html: ${JSON.stringify(HTML)}, base: "https://example.org/root/" }))`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        const links = r.value;
        expect(links).toContain("https://example.org/rel");
        expect(links).toContain("https://example.org/abs");
    });
    it("RF-JSH-11.8: webextract.meta exposes title and description", async () => {
        const code = `JSON.stringify(helpers.webextract.meta(${JSON.stringify(HTML)}))`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toMatchObject({ title: "Doc Title", description: "meta desc" });
    });
});
describe("RF-JSH-11c: feeds pack", () => {
    const RSS = "<rss version=\"2.0\"><channel><title>Blog</title><item><title>One</title><link>https://e.org/1</link><pubDate>Tue, 01 Oct 2026 10:00:00 GMT</pubDate></item><item><title>Two</title><link>https://e.org/2</link></item></channel></rss>";
    const ATOM = "<feed xmlns=\"http://www.w3.org/2005/Atom\"><title>A</title><entry><title>E1</title><link href=\"https://e.org/a1\"/></entry></feed>";
    it("RF-JSH-11.9: feeds.parse reads RSS channel title and items", async () => {
        const code = `JSON.stringify(helpers.feeds.parse(${JSON.stringify(RSS)}))`;
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        const feed = r.value;
        expect(feed.title).toBe("Blog");
        expect(feed.format).toBe("rss");
        expect(feed.items.length).toBe(2);
        expect(feed.items[0].link).toBe("https://e.org/1");
    });
    it("RF-JSH-11.10: feeds.parse handles Atom and rejects non-XML input with a tuple", async () => {
        const atom = await turn(`JSON.stringify(helpers.feeds.parse(${JSON.stringify(ATOM)}))`);
        expect(atom.kind).toBe("OK");
        const feed = atom.value;
        expect(feed.format).toBe("atom");
        expect(feed.items[0].title).toBe("E1");
        const bad = await turn("const r = helpers.feeds.parse(String.fromCharCode(110, 111)); JSON.stringify([r[0], typeof r[1]])");
        expect(bad.kind).toBe("OK");
        expect(bad.value[0]).toBeNull();
    });
});
describe("RF-JSH-11d: dates pack", () => {
    it("RF-JSH-11.11: dates.parse returns an ISO day and dates.format renders UTC", async () => {
        const r = await turn("const d = helpers.dates.parse(String.fromCharCode(50, 48, 50, 54) + \"-10-06T12:34:56Z\"); JSON.stringify([d.iso, d.date, helpers.dates.format(d.iso)])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual(["2026-10-06T12:34:56.000Z", "2026-10-06", "2026-10-06 12:34:56"]);
    });
    it("RF-JSH-11.12: dates.add and dates.diff are exact across month boundaries", async () => {
        const r = await turn("JSON.stringify([helpers.dates.add({ date: \"2026-01-31\", days: 1 }), helpers.dates.diff({ from: \"2026-03-01\", to: \"2026-03-31\" })])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual(["2026-02-01", 30]);
    });
    it("RF-JSH-11.13: dates.range and dates.start_of follow the calendar contract", async () => {
        const r = await turn("JSON.stringify([helpers.dates.range({ from: \"2026-10-05\", to: \"2026-10-07\" }), helpers.dates.start_of({ date: \"2026-10-06T15:20:00Z\", unit: \"month\" })])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([["2026-10-05", "2026-10-06", "2026-10-07"], "2026-10-01"]);
    });
});
describe("RF-JSH-11e: validate pack", () => {
    it("RF-JSH-11.14: validate.check accepts a good value and reports the failing paths", async () => {
        const code = "const schema = { type: \"object\", required: [\"name\", \"age\"], properties: { name: { type: \"string\", min: 2 }, age: { type: \"number\", min: 0 } } }; const good = helpers.validate.check({ value: { name: \"Ada\", age: 36 }, schema }); const bad = helpers.validate.check({ value: { name: \"A\", age: -1 }, schema }); JSON.stringify([good.ok, bad.ok, bad.errors.map((e) => e.path).sort()])";
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        const [goodOk, badOk, paths] = r.value;
        expect(goodOk).toBe(true);
        expect(badOk).toBe(false);
        expect(paths).toContain("name");
        expect(paths).toContain("age");
    });
    it("RF-JSH-11.15: validate predicates classify emails, urls and uuids", async () => {
        const r = await turn("JSON.stringify([helpers.validate.is_email(\"a@b.co\"), helpers.validate.is_email(\"nope\"), helpers.validate.is_url(\"https://x.dev/a\"), helpers.validate.is_uuid(\"3f2504e0-4f89-41d3-9a0c-0305e82c3301\")])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, false, true, true]);
    });
    it("RF-JSH-11.16: validate.check stays a tuple while validate.assert fails loudly", async () => {
        const code = "const c = helpers.validate.check({ value: 1, schema: { type: \"string\" } }); let threw = false; try { helpers.validate.assert({ value: 1, schema: { type: \"string\" } }); } catch (e) { threw = true; } JSON.stringify([c.ok, c.errors.length > 0, threw])";
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([false, true, true]);
    });
});

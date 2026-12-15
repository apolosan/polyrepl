// helpers/webextract.js — dependency-free readable-text extraction from HTML.
(function () {
  const LF = String.fromCharCode(10);
  const BLOCK_TAGS = "p|div|section|article|header|footer|li|tr|h1|h2|h3|h4|h5|h6|blockquote|pre|br|table|ul|ol";
  const BLOCK_RE = new RegExp("<(/|)(" + BLOCK_TAGS + ")[^>]*>", "gi");
  const TAG_RE = /<[^>]*>/g;
  const SCRIPT_RE = /<script[^>]*>[^]*?<[/]script>/gi;
  const STYLE_RE = /<style[^>]*>[^]*?<[/]style>/gi;
  const NOSCRIPT_RE = /<(nav|noscript|svg|template|iframe)[^>]*>[^]*?<[/](nav|noscript|svg|template|iframe)>/gi;
  const ENTITIES = [["&nbsp;", " "], ["&amp;", "&"], ["&lt;", "<"], ["&gt;", ">"], ["&quot;", '"'], ["&#39;", "'"], ["&apos;", "'"], ["&mdash;", "-"], ["&ndash;", "-"], ["&hellip;", "..."]];

  function decodeEntities(text) {
    let out = String(text);
    for (const pair of ENTITIES) out = out.split(pair[0]).join(pair[1]);
    return out.replace(/&#([0-9]+);/g, function (_m, code) { return String.fromCharCode(Number(code)); });
  }
  function stripTags(html) { return decodeEntities(String(html).replace(TAG_RE, " ")).replace(/[ \t\u00a0]+/g, " ").trim(); }
  function dropInvisible(html) {
    return String(html).replace(SCRIPT_RE, " ").replace(STYLE_RE, " ").replace(NOSCRIPT_RE, " ");
  }
  function htmlOf(a) {
    if (typeof a.html === "string") return a.html;
    if (a.url) { return a.html; }
    return String(a.html === undefined ? "" : a.html);
  }

  helpers.def("webextract", "title", "Document title from <title> or the first <h1>.",
    [{ name: "html", required: true }],
    function (a) {
      const html = helpers.unwrap(a.html, "html");
      const t = /<title[^>]*>([^]*?)<[/]title>/i.exec(html);
      if (t) return stripTags(t[1]);
      const h = /<h1[^>]*>([^]*?)<[/]h1>/i.exec(html);
      return h ? stripTags(h[1]) : "";
    });
  helpers.def("webextract", "meta", "Title, description, canonical url and og:title.",
    [{ name: "html", required: true }],
    function (a) {
      const html = helpers.unwrap(a.html, "html");
      const title = helpers.webextract.title(html);
      const desc = /<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html);
      const canonical = /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']*)["']/i.exec(html);
      const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html);
      return { title, description: desc ? decodeEntities(desc[1]) : "", canonical: canonical ? canonical[1] : "", og_title: og ? decodeEntities(og[1]) : "" };
    });
  helpers.def("webextract", "text", "Readable prose: invisible nodes dropped, blocks turned into lines.",
    [{ name: "html", required: true }, { name: "max_chars" }],
    function (a) {
      const html = helpers.unwrap(a.html, "html");
      const body = dropInvisible(html);
      const main = /<article[^>]*>([^]*?)<[/]article>/i.exec(body);
      const scope = main ? main[1] : body;
      const withBreaks = scope.replace(BLOCK_RE, LF);
      const text = stripTags(withBreaks).split(LF).map(function (l) { return l.trim(); }).filter(function (l) { return l.length > 0; }).join(LF);
      const max = typeof a.max_chars === "number" && a.max_chars > 0 ? a.max_chars : 0;
      return { title: helpers.webextract.title(html), text: max > 0 ? text.slice(0, max) : text, chars: text.length, truncated: max > 0 && text.length > max };
    });
  helpers.def("webextract", "links", "Absolute links found in the document (base resolves relative hrefs).",
    [{ name: "html", required: true }, { name: "base" }],
    function (a) {
      const html = helpers.unwrap(a.html, "html") === a.html ? helpers.unwrap(a.html, "html") : a.html;
      const base = typeof a.base === "string" ? a.base : "";
      const out = [];
      const re = /<a[^>]+href=["']([^"']+)["']/gi;
      let m;
      while ((m = re.exec(String(html))) !== null) {
        const href = decodeEntities(m[1]);
        if (href.startsWith("#") || href.startsWith("javascript:")) continue;
        try { out.push(base ? new URL(href, base).toString() : href); } catch { out.push(href); }
      }
      return out;
    });
  helpers.def("webextract", "markdown", "Readable text as lightweight markdown (headings, lists, links).",
    [{ name: "html", required: true }],
    function (a) {
      const html = helpers.unwrap(a.html, "html");
      let text = dropInvisible(html);
      text = text.replace(/<h([1-6])[^>]*>([^]*?)<[/]h\1>/gi, function (_m, level, body) { return LF + "#".repeat(Number(level)) + " " + stripTags(body) + LF; });
      text = text.replace(/<li[^>]*>([^]*?)<[/]li>/gi, function (_m, body) { return LF + "- " + stripTags(body); });
      text = text.replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([^]*?)<[/]a>/gi, function (_m, href, body) { return "[" + stripTags(body) + "](" + href + ")"; });
      text = text.replace(BLOCK_RE, LF);
      return stripTags(text).split(LF).map(function (l) { return l.trim(); }).filter(function (l) { return l.length > 0; }).join(LF);
    });
  helpers.def("webextract", "tables", "HTML tables as arrays of rows.",
    [{ name: "html", required: true }],
    function (a) {
      const html = helpers.unwrap(a.html, "html");
      const out = [];
      const tableRe = /<table[^>]*>([^]*?)<[/]table>/gi;
      let table;
      while ((table = tableRe.exec(html)) !== null) {
        const rows = [];
        const rowRe = /<tr[^>]*>([^]*?)<[/]tr>/gi;
        let row;
        while ((row = rowRe.exec(table[1])) !== null) {
          const cells = [];
          const cellRe = /<t[hd][^>]*>([^]*?)<[/]t[hd]>/gi;
          let cell;
          while ((cell = cellRe.exec(row[1])) !== null) cells.push(stripTags(cell[1]));
          if (cells.length > 0) rows.push(cells);
        }
        out.push(rows);
      }
      return out;
    });
  helpers.def("webextract", "extract", "One-shot extraction: title, meta, text and links.",
    [{ name: "html", required: true }, { name: "base" }],
    function (a) {
      const html = helpers.unwrap(a.html, "html");
      const text = helpers.webextract.text(html);
      return { title: text.title, meta: helpers.webextract.meta(html), text: text.text, links: helpers.webextract.links({ html, base: a.base }).slice(0, 200) };
    });
})();
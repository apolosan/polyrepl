// helpers/pdf.js — PDF text extraction (FlateDecode via node:zlib, no dependencies).
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const zlib = nodeRequire("node:zlib");
  const LF = String.fromCharCode(10);

  function inflate(buffer) {
    try { return zlib.inflateSync(buffer); }
    catch { try { return zlib.inflateRawSync(buffer); } catch { return null; } }
  }
  function decodePdfText(literal) {
    let out = "";
    let i = 0;
    while (i < literal.length) {
      const c = literal[i];
      if (c !== String.fromCharCode(92)) { out += c; i += 1; continue; }
      const next = literal[i + 1];
      if (next === "n") { out += String.fromCharCode(10); i += 2; continue; }
      if (next === "r") { out += String.fromCharCode(13); i += 2; continue; }
      if (next === "t") { out += String.fromCharCode(9); i += 2; continue; }
      if (next === "b" || next === "f") { i += 2; continue; }
      if (/[0-7]/.test(next || "")) {
        let oct = "";
        let j = i + 1;
        while (j < literal.length && oct.length < 3 && /[0-7]/.test(literal[j])) { oct += literal[j]; j += 1; }
        out += String.fromCharCode(parseInt(oct, 8));
        i = j;
        continue;
      }
      out += next || "";
      i += 2;
    }
    return out;
  }
  function textFromContent(content) {
    const parts = [];
    const literalRe = /[(]([^()\\]|\\[^)])*[)]/g;
    const hexRe = /<([0-9A-Fa-f\s]+)>/g;
    let m;
    while ((m = literalRe.exec(content)) !== null) {
      parts.push(decodePdfText(m[0].slice(1, -1)));
    }
    while ((m = hexRe.exec(content)) !== null) {
      const hex = m[1].replace(/\s+/g, "");
      let s = "";
      for (let i = 0; i + 1 < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      parts.push(s);
    }
    return parts.join(" ").replace(/[ \t]+/g, " ").trim();
  }
  function streamsOf(buffer) {
    const text = buffer.toString("latin1");
    const out = [];
    let idx = 0;
    while (true) {
      const start = text.indexOf("stream", idx);
      if (start < 0) break;
      let dataStart = start + 6;
      if (text[dataStart] === String.fromCharCode(13)) dataStart += 1;
      if (text[dataStart] === LF) dataStart += 1;
      const end = text.indexOf("endstream", dataStart);
      if (end < 0) break;
      const dictStart = text.lastIndexOf("<<", start);
      const dict = dictStart >= 0 ? text.slice(dictStart, start) : "";
      const raw = buffer.slice(dataStart, end);
      out.push({ raw, flate: dict.includes("FlateDecode") });
      idx = end + 9;
    }
    return out;
  }

  helpers.def("pdf", "info", "Basic PDF facts: byte size, page count estimate, encryption flag.",
    [{ name: "path", required: true }],
    function (a) {
      let buffer;
      try { buffer = fs.readFileSync(a.path); } catch (e) { return [null, "pdf.info: " + String(e && e.message ? e.message : e)]; }
      const text = buffer.toString("latin1");
      const version = (/^%PDF-([0-9.]+)/.exec(text) || [])[1] || "unknown";
      const pages = (text.match(/[/]Type\s*[/]Page[^s]/g) || []).length;
      return { path: a.path, bytes: buffer.length, version, pages, encrypted: text.includes("/Encrypt") };
    });
  helpers.def("pdf", "text", "Extract text per page from a PDF (FlateDecode and uncompressed streams).",
    [{ name: "path", required: true }, { name: "max_pages", type: "number" }, { name: "max_chars", type: "number" }],
    function (a) {
      let buffer;
      try { buffer = fs.readFileSync(a.path); } catch (e) { return [null, "pdf.text: " + String(e && e.message ? e.message : e)]; }
      if (!buffer.slice(0, 5).toString("latin1").startsWith("%PDF")) return [null, "pdf.text: not a PDF file"];
      const pages = [];
      for (const stream of streamsOf(buffer)) {
        let data = stream.raw;
        if (stream.flate) { const inflated = inflate(data); if (inflated) data = inflated; }
        const content = data.toString("latin1");
        if (!/(TJ|Tj)/.test(content)) continue;
        const text = textFromContent(content);
        if (text.length > 0) pages.push(text);
      }
      const maxPages = typeof a.max_pages === "number" && a.max_pages > 0 ? a.max_pages : 50;
      const maxChars = typeof a.max_chars === "number" && a.max_chars > 0 ? a.max_chars : 20000;
      const bounded = pages.slice(0, maxPages).map(function (p) { return p.slice(0, maxChars); });
      return { pages: bounded, page_count: pages.length, chars: bounded.join("").length, text: bounded.join(String.fromCharCode(10)) };
    });
  helpers.def("pdf", "streams", "Count content streams, split by FlateDecode vs raw.",
    [{ name: "path", required: true }],
    function (a) {
      let buffer;
      try { buffer = fs.readFileSync(a.path); } catch (e) { return [null, "pdf.streams: " + String(e && e.message ? e.message : e)]; }
      const streams = streamsOf(buffer);
      return { total: streams.length, flate: streams.filter(function (s) { return s.flate; }).length };
    });
})();
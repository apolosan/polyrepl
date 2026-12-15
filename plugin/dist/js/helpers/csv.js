// helpers/csv.js — RFC-4180 CSV/TSV parse, encode, read and write. Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const LF = String.fromCharCode(10);
  const CR = String.fromCharCode(13);
  const QUOTE = String.fromCharCode(34);

  function parseText(text, delimiter, quote) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    let i = 0;
    const s = String(text);
    while (i < s.length) {
      const c = s[i];
      if (inQuotes) {
        if (c === quote) {
          if (s[i + 1] === quote) { field += quote; i += 2; continue; }
          inQuotes = false; i += 1; continue;
        }
        field += c; i += 1; continue;
      }
      if (c === quote && field.length === 0) { inQuotes = true; i += 1; continue; }
      if (c === delimiter) { row.push(field); field = ""; i += 1; continue; }
      if (c === LF || c === CR) {
        if (c === CR && s[i + 1] === LF) i += 1;
        row.push(field); field = "";
        rows.push(row); row = [];
        i += 1; continue;
      }
      field += c; i += 1;
    }
    if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
    return rows;
  }

  function encodeText(rows, delimiter, quote, header) {
    const out = [];
    if (header && Array.isArray(header)) out.push(encodeRow(header, delimiter, quote));
    for (const r of rows) out.push(encodeRow(r, delimiter, quote));
    return out.join(LF);
  }

  function encodeRow(row, delimiter, quote) {
    return (Array.isArray(row) ? row : [row]).map(function (value) {
      const s = value === null || value === undefined ? "" : String(value);
      const needsQuotes = s.includes(delimiter) || s.includes(quote) || s.includes(LF) || s.includes(CR);
      if (!needsQuotes) return s;
      return quote + s.split(quote).join(quote + quote) + quote;
    }).join(delimiter);
  }

  helpers.def("csv", "parse", "Parse CSV/TSV text into rows (header=true yields objects).",
    [{ name: "text", required: true }, { name: "options" }],
    function (a) {
      const text = helpers.unwrap(a.text, "text");
      if (typeof text !== "string") return [null, "csv.parse: text must be a string"];
      const o = a.options && typeof a.options === "object" ? a.options : {};
      const delim = o.delimiter || (o.tsv ? String.fromCharCode(9) : ",");
      const rows = parseText(text, delim, o.quote || QUOTE);
      const limit = typeof o.max_rows === "number" ? o.max_rows : 0;
      const bounded = limit > 0 ? rows.slice(0, limit) : rows;
      if (!o.header) return bounded;
      if (bounded.length === 0) return [];
      const keys = bounded[0];
      return bounded.slice(1).map(function (r) {
        const obj = {};
        for (let i = 0; i < keys.length; i += 1) obj[keys[i]] = r[i] === undefined ? null : r[i];
        return obj;
      });
    });
  helpers.def("csv", "encode", "Encode rows (arrays or objects) as CSV text.",
    [{ name: "rows", type: "array", required: true }, { name: "options" }],
    function (a) {
      const o = a.options && typeof a.options === "object" ? a.options : {};
      const delim = o.delimiter || (o.tsv ? String.fromCharCode(9) : ",");
      const rows = a.rows;
      const asObjects = rows.length > 0 && rows[0] !== null && typeof rows[0] === "object" && !Array.isArray(rows[0]);
      if (!asObjects) return encodeText(rows, delim, o.quote || QUOTE, null);
      const keys = Object.keys(rows[0]);
      const table = rows.map((r) => keys.map((k) => (r && r[k] !== undefined ? r[k] : null)));
      return encodeText(table, delim, o.quote || QUOTE, o.header === false ? null : keys);
    });
  helpers.def("csv", "read", "Read and parse a CSV file. Returns [rows, error].",
    [{ name: "path", required: true }, { name: "options" }],
    function (a) {
      let text = "";
      try { text = fs.readFileSync(a.path, "utf8"); }
      catch (e) { return [null, "csv.read: " + String(e && e.message ? e.message : e)]; }
      const o = a.options && typeof a.options === "object" ? a.options : {};
      const delim = o.delimiter || (a.path.endsWith(".tsv") ? String.fromCharCode(9) : ",");
      const rows = parseText(text, delim, o.quote || QUOTE);
      if (!o.header) return [rows, null];
      if (rows.length === 0) return [[], null];
      const keys = rows[0];
      return [rows.slice(1).map(function (r) {
        const obj = {};
        for (let i = 0; i < keys.length; i += 1) obj[keys[i]] = r[i] === undefined ? null : r[i];
        return obj;
      }), null];
    });
  helpers.def("csv", "write", "Write rows to a CSV file. Returns [path, error].",
    [{ name: "path", required: true }, { name: "rows", type: "array", required: true }, { name: "options" }],
    function (a) {
      const o = a.options && typeof a.options === "object" ? a.options : {};
      const delim = o.delimiter || (String(a.path).endsWith(".tsv") ? String.fromCharCode(9) : ",");
      const rows = a.rows;
      const asObjects = rows.length > 0 && rows[0] !== null && typeof rows[0] === "object" && !Array.isArray(rows[0]);
      let text;
      if (asObjects) {
        const keys = Object.keys(rows[0]);
        text = encodeText(rows.map((r) => keys.map((k) => (r && r[k] !== undefined ? r[k] : null))), delim, o.quote || QUOTE, o.header === false ? null : keys);
      } else {
        text = encodeText(rows, delim, o.quote || QUOTE, null);
      }
      try { fs.writeFileSync(a.path, text + LF, "utf8"); }
      catch (e) { return [null, "csv.write: " + String(e && e.message ? e.message : e)]; }
      return [a.path, null];
    });
})();
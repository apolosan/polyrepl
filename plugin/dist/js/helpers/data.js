// helpers/data.js — row operations mirroring the Python `data` pack (callables become
// explicit {column, op, value} conditions, since functions cannot cross the bridge).
(function () {
  const rowsOf = (v) => (Array.isArray(v) ? v.filter((r) => r !== null && typeof r === "object") : []);

  helpers.def("data", "head", "First n rows (default 10).",
    [{ name: "rows", type: "array", required: true }, { name: "n", type: "number" }],
    function (a) { return rowsOf(a.rows).slice(0, typeof a.n === "number" ? a.n : 10); });
  helpers.def("data", "tail", "Last n rows (default 10).",
    [{ name: "rows", type: "array", required: true }, { name: "n", type: "number" }],
    function (a) { const rows = rowsOf(a.rows); const n = typeof a.n === "number" ? a.n : 10; return rows.slice(Math.max(0, rows.length - n)); });
  helpers.def("data", "select", "Project the given columns.",
    [{ name: "rows", type: "array", required: true }, { name: "cols", type: "array", required: true }],
    function (a) { return helpers.df.select({ rows: a.rows, columns: a.cols }); });
  helpers.def("data", "where", "Filter rows with a {column, op, value} condition.",
    [{ name: "rows", type: "array", required: true }, { name: "column", required: true }, { name: "op" }, { name: "value" }],
    function (a) { return helpers.df.filter({ rows: a.rows, column: a.column, op: a.op || "==", value: a.value }); });
  helpers.def("data", "sort_by", "Sort rows by a key (reverse=true for descending).",
    [{ name: "rows", type: "array", required: true }, { name: "key", required: true }, { name: "reverse" }],
    function (a) { return helpers.df.sort({ rows: a.rows, by: a.key, desc: a.reverse === true }); });
  helpers.def("data", "group_by", "Group rows by key -> { value: [rows] }.",
    [{ name: "rows", type: "array", required: true }, { name: "key", required: true }],
    function (a) {
      const out = {};
      for (const row of rowsOf(a.rows)) {
        const k = String(row[a.key]);
        if (!out[k]) out[k] = [];
        out[k].push(row);
      }
      return out;
    });
  helpers.def("data", "count_by", "Count rows per key -> { value: n }.",
    [{ name: "rows", type: "array", required: true }, { name: "key", required: true }],
    function (a) {
      const grouped = helpers.data.group_by({ rows: a.rows, key: a.key });
      const out = {};
      for (const k of Object.keys(grouped)) out[k] = grouped[k].length;
      return out;
    });
  helpers.def("data", "unique", "One row per distinct key value (first occurrence wins).",
    [{ name: "rows", type: "array", required: true }, { name: "key", required: true }],
    function (a) {
      const seen = new Set();
      const out = [];
      for (const row of rowsOf(a.rows)) {
        const k = String(row[a.key]);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(row);
      }
      return out;
    });
  helpers.def("data", "aggregate", "Group by key and aggregate a column (sum/mean/min/max/count).",
    [{ name: "rows", type: "array", required: true }, { name: "key", required: true }, { name: "column", required: true }, { name: "op" }],
    function (a) {
      const grouped = helpers.data.group_by({ rows: a.rows, key: a.key });
      const out = [];
      for (const k of Object.keys(grouped)) {
        const rec = {};
        rec[a.key] = grouped[k][0][a.key];
        const agg = helpers.df.groupby_agg({ rows: grouped[k], by: a.key, agg: { [a.column]: a.op || "sum" } });
        const merged = agg[0] || {};
        for (const col of Object.keys(merged)) if (col !== a.key) rec[col] = merged[col];
        out.push(rec);
      }
      return out;
    });
  helpers.def("data", "read_csv", "Read a CSV file into object rows. Returns [rows, error].",
    [{ name: "path", required: true }],
    function (a) { return helpers.csv.read({ path: a.path, options: { header: true } }); });
  helpers.def("data", "write_csv", "Write object rows to a CSV file. Returns [path, error].",
    [{ name: "path", required: true }, { name: "rows", type: "array", required: true }],
    function (a) { return helpers.csv.write({ path: a.path, rows: a.rows }); });
  helpers.def("data", "read_json", "Read a JSON file. Returns [value, error].",
    [{ name: "path", required: true }],
    function (a) {
      const fs = globalThis.require("node:fs");
      try { return [JSON.parse(fs.readFileSync(a.path, "utf8")), null]; }
      catch (e) { return [null, "data.read_json: " + String(e && e.message ? e.message : e)]; }
    });
  helpers.def("data", "write_json", "Write a value as pretty JSON. Returns [path, error].",
    [{ name: "path", required: true }, { name: "obj" }],
    function (a) {
      const fs = globalThis.require("node:fs");
      try { fs.writeFileSync(a.path, JSON.stringify(helpers.unwrap(a.obj, "obj"), null, 2), "utf8"); return [a.path, null]; }
      catch (e) { return [null, "data.write_json: " + String(e && e.message ? e.message : e)]; }
    });
})();

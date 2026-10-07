// helpers/arrow.js — columnar tables over plain arrays (Arrow-like, no deps).
(function () {
  const rowsOf = (v) => (Array.isArray(v) ? v.filter((r) => r !== null && typeof r === "object") : []);

  helpers.def("arrow", "from_objects", "Build a columnar table {columns, <col>: [...]} from object rows.",
    [{ name: "rows", type: "array", required: true }, { name: "columns" }],
    function (a) {
      const rows = rowsOf(a.rows);
      const columns = Array.isArray(a.columns) && a.columns.length > 0 ? a.columns : (rows.length === 0 ? [] : Object.keys(rows[0]));
      const table = { columns, length: rows.length };
      for (const col of columns) table[col] = rows.map((r) => (r[col] === undefined ? null : r[col]));
      return table;
    });
  helpers.def("arrow", "to_objects", "Convert a columnar table back to object rows.",
    [{ name: "table", required: true }],
    function (a) {
      const t = a.table && typeof a.table === "object" ? a.table : {};
      const columns = Array.isArray(t.columns) ? t.columns : [];
      const len = typeof t.length === "number" ? t.length : (columns.length > 0 && Array.isArray(t[columns[0]]) ? t[columns[0]].length : 0);
      const out = [];
      for (let i = 0; i < len; i += 1) {
        const row = {};
        for (const col of columns) row[col] = Array.isArray(t[col]) ? t[col][i] : null;
        out.push(row);
      }
      return out;
    });
  helpers.def("arrow", "select", "Keep only the named columns.",
    [{ name: "table", required: true }, { name: "columns", type: "array", required: true }],
    function (a) {
      const t = a.table || {};
      const out = { columns: a.columns.slice(), length: t.length };
      for (const col of a.columns) out[col] = Array.isArray(t[col]) ? t[col].slice() : [];
      return out;
    });
  helpers.def("arrow", "slice", "Row slice [start, end) applied to every column.",
    [{ name: "table", required: true }, { name: "start", type: "number" }, { name: "end", type: "number" }],
    function (a) {
      const t = a.table || {};
      const columns = Array.isArray(t.columns) ? t.columns : [];
      const start = typeof a.start === "number" ? a.start : 0;
      const end = typeof a.end === "number" ? a.end : (t.length || 0);
      const out = { columns, length: Math.max(0, end - start) };
      for (const col of columns) out[col] = Array.isArray(t[col]) ? t[col].slice(start, end) : [];
      return out;
    });
  helpers.def("arrow", "concat", "Vertically concatenate tables with the same columns.",
    [{ name: "tables", type: "array", required: true }],
    function (a) {
      const tables = Array.isArray(a.tables) ? a.tables : [];
      const columns = tables.length > 0 && Array.isArray(tables[0].columns) ? tables[0].columns.slice() : [];
      const out = { columns, length: 0 };
      for (const col of columns) out[col] = [];
      for (const t of tables) {
        const len = typeof t.length === "number" ? t.length : 0;
        out.length += len;
        for (const col of columns) {
          const src = Array.isArray(t[col]) ? t[col] : [];
          for (let i = 0; i < len; i += 1) out[col].push(i < src.length ? src[i] : null);
        }
      }
      return out;
    });
  helpers.def("arrow", "column_summary", "Per-column type, null count and min/max (numeric only).",
    [{ name: "table", required: true }],
    function (a) {
      const t = a.table || {};
      const columns = Array.isArray(t.columns) ? t.columns : [];
      const out = {};
      for (const col of columns) {
        const values = Array.isArray(t[col]) ? t[col] : [];
        const nonNull = values.filter((v) => v !== null && v !== undefined);
        const nums = nonNull.filter((v) => typeof v === "number");
        out[col] = {
          type: nonNull.length === 0 ? "empty" : typeof nonNull[0],
          count: values.length, nulls: values.length - nonNull.length,
          min: nums.length > 0 ? Math.min.apply(null, nums) : null,
          max: nums.length > 0 ? Math.max.apply(null, nums) : null,
        };
      }
      return out;
    });
})();
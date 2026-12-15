// helpers/df.js — dataframe operations over arrays of objects. Zero deps.
(function () {
  const rowsOf = (v) => (Array.isArray(v) ? v.filter((r) => r !== null && typeof r === "object") : []);
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

  function compare(op, left, right) {
    if (op === "==" || op === "=") return left === right;
    if (op === "!=") return left !== right;
    if (op === ">") return left > right;
    if (op === ">=") return left >= right;
    if (op === "<") return left < right;
    if (op === "<=") return left <= right;
    if (op === "contains") return String(left).includes(String(right));
    if (op === "in") return Array.isArray(right) && right.includes(left);
    return false;
  }

  helpers.def("df", "filter", "Keep rows where column <op> value (the AND of all conditions).",
    [{ name: "rows", type: "array", required: true }, { name: "column" }, { name: "op" }, { name: "value" }, { name: "conditions" }],
    function (a) {
      const rows = rowsOf(a.rows);
      const conds = Array.isArray(a.conditions) && a.conditions.length > 0
        ? a.conditions
        : [{ column: a.column, op: a.op || "==", value: a.value }];
      return rows.filter(function (row) {
        return conds.every(function (c) { return compare(c.op || "==", row[c.column], c.value); });
      });
    });
  helpers.def("df", "select", "Project columns (aliases supported via {name: as}).",
    [{ name: "rows", type: "array", required: true }, { name: "columns", required: true }],
    function (a) {
      const spec = a.columns;
      const map = Array.isArray(spec) ? spec : Object.keys(spec).map(function (k) { return ({ as: k, name: spec[k] }); });
      return rowsOf(a.rows).map(function (row) {
        const out = {};
        for (const item of map) {
          const target = typeof item === "string" ? item : (item.as || item.name);
          const source = typeof item === "string" ? item : (item.name || item.as);
          out[target] = row[source];
        }
        return out;
      });
    });
  helpers.def("df", "sort", "Sort rows by a column (desc default false).",
    [{ name: "rows", type: "array", required: true }, { name: "by", required: true }, { name: "desc" }],
    function (a) {
      const dir = a.desc === true ? -1 : 1;
      return rowsOf(a.rows).slice().sort(function (x, y) {
        const l = x[a.by], r = y[a.by];
        if (l === r) return 0;
        return (l > r ? 1 : -1) * dir;
      });
    });
  helpers.def("df", "groupby_agg", "Group rows and aggregate numeric columns: agg = {col: \"sum\"|\"mean\"|\"min\"|\"max\"|\"count\"}.",
    [{ name: "rows", type: "array", required: true }, { name: "by", required: true }, { name: "agg", required: true }],
    function (a) {
      const groups = new Map();
      for (const row of rowsOf(a.rows)) {
        const key = String(row[a.by]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      const out = [];
      for (const [key, members] of groups) {
        const rec = {};
        rec[a.by] = members[0][a.by];
        for (const col of Object.keys(a.agg)) {
          const op = a.agg[col];
          const values = members.map((m) => num(m[col])).filter((v) => v !== null);
          if (op === "count") rec[col + "_count"] = members.length;
          else if (op === "sum") rec[col + "_sum"] = values.reduce((s, v) => s + v, 0);
          else if (op === "mean") rec[col + "_mean"] = values.length === 0 ? null : values.reduce((s, v) => s + v, 0) / values.length;
          else if (op === "min") rec[col + "_min"] = values.length === 0 ? null : Math.min.apply(null, values);
          else if (op === "max") rec[col + "_max"] = values.length === 0 ? null : Math.max.apply(null, values);
        }
        out.push(rec);
      }
      return out.sort((x, y) => (x[a.by] > y[a.by] ? 1 : x[a.by] < y[a.by] ? -1 : 0));
    });
  helpers.def("df", "describe", "Per-column numeric summary: count, mean, min, max, stdev.",
    [{ name: "rows", type: "array", required: true }],
    function (a) {
      const rows = rowsOf(a.rows);
      const out = {};
      if (rows.length === 0) return out;
      for (const col of Object.keys(rows[0])) {
        const values = rows.map((r) => num(r[col])).filter((v) => v !== null);
        if (values.length === 0) continue;
        const mean = values.reduce((s, v) => s + v, 0) / values.length;
        out[col] = {
          count: values.length, mean, min: Math.min.apply(null, values), max: Math.max.apply(null, values),
          stdev: values.length > 1 ? Math.sqrt(values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (values.length - 1)) : 0,
        };
      }
      return out;
    });
  helpers.def("df", "head", "First n rows (default 5).",
    [{ name: "rows", type: "array", required: true }, { name: "n", type: "number" }],
    function (a) { return rowsOf(a.rows).slice(0, typeof a.n === "number" ? a.n : 5); });
  helpers.def("df", "columns", "Column names of the first row.",
    [{ name: "rows", type: "array", required: true }],
    function (a) { const rows = rowsOf(a.rows); return rows.length === 0 ? [] : Object.keys(rows[0]); });
  helpers.def("df", "map", "Apply a builtin transform to one column (trim, lower, upper, abs, round, tonum).",
    [{ name: "rows", type: "array", required: true }, { name: "column", required: true }, { name: "transform", required: true }],
    function (a) {
      return rowsOf(a.rows).map(function (row) {
        const value = row[a.column];
        let next = value;
        if (a.transform === "trim") next = String(value).trim();
        else if (a.transform === "lower") next = String(value).toLowerCase();
        else if (a.transform === "upper") next = String(value).toUpperCase();
        else if (a.transform === "abs") next = Math.abs(Number(value));
        else if (a.transform === "round") next = Math.round(Number(value));
        else if (a.transform === "tonum") next = Number(value);
        const out = Object.assign({}, row);
        out[a.column] = next;
        return out;
      });
    });
  helpers.def("df", "join", "Inner join two row sets on a key (right values win on conflicts).",
    [{ name: "left", type: "array", required: true }, { name: "right", type: "array", required: true }, { name: "on", required: true }],
    function (a) {
      const index = new Map();
      for (const row of rowsOf(a.right)) index.set(String(row[a.on]), row);
      const out = [];
      for (const row of rowsOf(a.left)) {
        const match = index.get(String(row[a.on]));
        if (match) out.push(Object.assign({}, row, match));
      }
      return out;
    });
  helpers.def("df", "to_csv", "Serialize rows to CSV text via the csv pack.",
    [{ name: "rows", type: "array", required: true }],
    function (a) { return helpers.csv.encode(a.rows); });
})();
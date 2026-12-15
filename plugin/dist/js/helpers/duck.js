// helpers/duck.js — SQL analytics over in-memory tables via node:sqlite. Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const sqlite = nodeRequire("node:sqlite");
  const rowsOf = (v) => (Array.isArray(v) ? v.filter((r) => r !== null && typeof r === "object") : []);

  function columnType(values) {
    const nonNull = values.filter(function (v) { return v !== null && v !== undefined; });
    if (nonNull.length === 0) return "TEXT";
    if (nonNull.every(function (v) { return typeof v === "number"; })) return "REAL";
    if (nonNull.every(function (v) { return typeof v === "boolean"; })) return "INTEGER";
    return "TEXT";
  }
  function literal(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === "number") return value;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "object") return JSON.stringify(value);
    return String(value);
  }

  function loadTable(db, name, rows) {
    const data = rowsOf(rows);
    if (data.length === 0) {
      db.exec("create table " + name + " (empty TEXT)");
      return 0;
    }
    const columns = Object.keys(data[0]);
    const defs = columns.map(function (c) { return c + " " + columnType(data.map(function (r) { return r[c]; })); }).join(", ");
    db.exec("create table " + name + " (" + defs + ")");
    const placeholders = columns.map(function () { return "?"; }).join(", ");
    const stmt = db.prepare("insert into " + name + " (" + columns.join(", ") + ") values (" + placeholders + ")");
    for (const row of data) stmt.run.apply(stmt, columns.map(function (c) { return literal(row[c]); }));
    return data.length;
  }

  function runQuery(tables, sql, limit) {
    const db = new sqlite.DatabaseSync(":memory:");
    const loaded = {};
    try {
      for (const name of Object.keys(tables || {})) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { ok: false, rows: [], error: "duck.query: invalid table name \"" + name + "\"" };
        loaded[name] = loadTable(db, name, tables[name]);
      }
      const stmt = db.prepare(sql);
      const rows = stmt.all();
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      const cap = typeof limit === "number" && limit > 0 ? limit : 1000;
      return { ok: true, rows: rows.slice(0, cap), columns, row_count: rows.length, loaded, truncated: rows.length > cap, error: null };
    } catch (e) {
      return { ok: false, rows: [], columns: [], row_count: 0, loaded, truncated: false, error: String(e && e.message ? e.message : e) };
    } finally {
      try { db.close(); } catch { /* ignore */ }
    }
  }

  helpers.def("duck", "query", "Run SQL over in-memory tables built from row arrays. Never throws.",
    [{ name: "sql", required: true }, { name: "tables" }, { name: "limit", type: "number" }],
    function (a) {
      const sql = String(helpers.unwrap(a.sql, "sql"));
      const tables = a.tables && typeof a.tables === "object" ? a.tables : {};
      return runQuery(tables, sql, a.limit);
    });
  helpers.def("duck", "load_csv", "Parse a CSV file into rows and run SQL against table \"t\".",
    [{ name: "path", required: true }, { name: "sql", required: true }, { name: "header" }, { name: "limit", type: "number" }],
    function (a) {
      const parsed = helpers.csv.read({ path: a.path, options: { header: a.header === false ? false : true } });
      if (parsed[0] === null) return { ok: false, rows: [], error: parsed[1] };
      const rows = parsed[0];
      if (Array.isArray(rows) && rows.length > 0 && Array.isArray(rows[0])) {
        return runQuery({ t: rows.map(function (r) { const o = {}; r.forEach(function (v, i) { o["c" + i] = v; }); return o; }) }, String(a.sql), a.limit);
      }
      return runQuery({ t: rows }, String(a.sql), a.limit);
    });
  helpers.def("duck", "describe", "Table summary: rows, columns and per-column type.",
    [{ name: "tables", required: true }],
    function (a) {
      const tables = a.tables && typeof a.tables === "object" ? a.tables : {};
      const out = {};
      for (const name of Object.keys(tables)) {
        const rows = rowsOf(tables[name]);
        const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
        const types = {};
        for (const c of columns) types[c] = columnType(rows.map(function (r) { return r[c]; })).toLowerCase();
        out[name] = { rows: rows.length, columns, types };
      }
      return out;
    });
})();
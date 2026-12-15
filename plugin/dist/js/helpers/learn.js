// helpers/learn.js — READ-ONLY access to .agent/learning (the Python learner owns writes).
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");
  const LF = String.fromCharCode(10);
  const WRITE_RE = /^[ \t]*(insert|update|delete|drop|create|alter|replace|attach|pragma|vacuum|begin|commit|rollback)/i;

  function rootOf(a) { const raw = helpers.unwrap(a ? a.root : undefined, "root"); return typeof raw === "string" && raw.length > 0 ? raw : process.cwd(); }
  function dirOf(a) { return path.join(rootOf(a), ".agent", "learning"); }
  function dbPathOf(a) { return path.join(dirOf(a), "learning.sqlite"); }
  function readJson(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }

  /** node:sqlite throws on integers above 2^53; BigInt mode + JSON-safe values. */
  function normalizeRow(row) {
    const out = {};
    for (const key of Object.keys(row)) {
      const value = row[key];
      out[key] = typeof value === "bigint" ? String(value) : (Buffer.isBuffer(value) ? value.toString("hex") : value);
    }
    return out;
  }
  function statementOf(db, sql) {
    const stmt = db.prepare(sql);
    if (typeof stmt.setReadBigInts === "function") { try { stmt.setReadBigInts(true); } catch { /* older node */ } }
    return stmt;
  }

  function openDb(a) {
    const sqlite = nodeRequire("node:sqlite");
    const file = dbPathOf(a);
    if (!fs.existsSync(file)) return null;
    try { return new sqlite.DatabaseSync(file, { readOnly: true }); }
    catch { try { return new sqlite.DatabaseSync(file); } catch { return null; } }
  }

  helpers.def("learn", "tables", "Table names in the learning database (empty when absent).",
    [{ name: "root" }],
    function (a) {
      const db = openDb(a);
      if (!db) return [];
      try {
        return db.prepare("select name from sqlite_master where type = 'table' order by name").all().map(function (r) { return r.name; });
      } catch { return []; } finally { try { db.close(); } catch { /* ignore */ } }
    });
  helpers.def("learn", "counts", "Row counts per table (max(rowid) by default; pass exact=true for count(*)).",
    [{ name: "root" }, { name: "exact" }],
    function (a) {
      const out = { actions: 0, environments: 0, pairs: 0, tables: [], rows: {}, source: "none", error: null, exact: Boolean(a && a.exact === true) };
      const db = openDb(a);
      if (!db) { out.error = "learn.counts: learning.sqlite not found under " + dirOf(a); return out; }
      try {
        const tables = statementOf(db, "select name from sqlite_master where type = 'table'").all().map(function (r) { return r.name; });
        out.tables = tables;
        out.source = "sqlite";
        out.rows = {};
        for (const t of tables) { if (t === "sqlite_sequence") continue; out.rows[t] = 0; }
        // RF-JSH-13: max(rowid) is exact for these append-only stores and O(1)-ish
        // (count(*) took 6s on cluster_members with 972k rows). `exact: true` opts
        // into the full scan when the caller really needs it.
        const exact = a && a.exact === true;
        const count = function (name) {
          if (!tables.includes(name)) return 0;
          try {
            const sql = exact ? "select count(*) as n from " + name : "select max(rowid) as n from " + name;
            const n = statementOf(db, sql).get().n;
            return n === null || n === undefined ? 0 : Number(n);
          } catch { return 0; }
        };
        for (const t of Object.keys(out.rows)) out.rows[t] = count(t);
        // Legacy aliases: v2 used actions/environments, v3 stores bodies/turns/pairs.
        out.actions = count("actions") || count("bodies");
        out.environments = count("environments") || count("turns");
        out.pairs = count("pairs");
      } catch (e) { out.error = "learn.counts: " + String(e && e.message ? e.message : e); }
      finally { try { db.close(); } catch { /* ignore */ } }
      return out;
    });
  helpers.def("learn", "query", "Run a READ-ONLY SQL query (SELECT/WITH only) against learning.sqlite.",
    [{ name: "sql", required: true }, { name: "limit", type: "number" }, { name: "root" }],
    function (a) {
      const sql = String(helpers.unwrap(a.sql, "sql")).trim();
      if (!/^(select|with)/i.test(sql) || WRITE_RE.test(sql)) return [null, "learn.query: read-only store — only SELECT/WITH statements are accepted"];
      const db = openDb(a);
      if (!db) return [null, "learn.query: learning.sqlite not found under " + dirOf(a)];
      try {
        const rows = statementOf(db, sql).all().map(normalizeRow);
        const limit = typeof a.limit === "number" && a.limit > 0 ? a.limit : 200;
        return [rows.slice(0, limit), null];
      } catch (e) { return [null, "learn.query: " + String(e && e.message ? e.message : e)]; }
      finally { try { db.close(); } catch { /* ignore */ } }
    });
  helpers.def("learn", "samples", "First rows of a learning table (read-only, bounded).",
    [{ name: "table", required: true }, { name: "limit", type: "number" }, { name: "root" }],
    function (a) {
      const table = String(helpers.unwrap(a.table, "table"));
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) return [null, "learn.samples: invalid table name"];
      return helpers.learn.query({ sql: "select * from " + table, limit: typeof a.limit === "number" ? a.limit : 5, root: a.root });
    });
  helpers.def("learn", "status", "v3 learner status (v3_status.json).",
    [{ name: "root" }],
    function (a) { return readJson(path.join(dirOf(a), "v3_status.json")) || [null, "learn.status: v3_status.json not found"]; });
  helpers.def("learn", "config", "Learner configuration (config.json).",
    [{ name: "root" }],
    function (a) { return readJson(path.join(dirOf(a), "config.json")) || [null, "learn.config: config.json not found"]; });
  helpers.def("learn", "recommendations", "Top-K recommendations written by the Python learner.",
    [{ name: "root" }],
    function (a) { return readJson(path.join(dirOf(a), "recommendations.json")) || [null, "learn.recommendations: recommendations.json not found"]; });
  helpers.def("learn", "situation", "Latest environment interpretation (situation.json).",
    [{ name: "root" }],
    function (a) { return readJson(path.join(dirOf(a), "situation.json")) || [null, "learn.situation: situation.json not found"]; });
  helpers.def("learn", "telemetry_tail", "Last n telemetry JSONL records (default 20, max 500).",
    [{ name: "n", type: "number" }, { name: "root" }],
    function (a) {
      const file = path.join(dirOf(a), "telemetry.jsonl");
      let text = "";
      try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
      const rows = text.split(LF).filter(function (l) { return l.trim().length > 0; });
      const n = typeof a.n === "number" && a.n > 0 ? Math.min(Math.floor(a.n), 500) : 20;
      return rows.slice(Math.max(0, rows.length - n)).map(function (l) {
        try { return JSON.parse(l); } catch { return { raw: l }; }
      });
    });
  helpers.def("learn", "artifacts", "Files present in .agent/learning with their sizes.",
    [{ name: "root" }],
    function (a) {
      const dir = dirOf(a);
      let list = [];
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
      return list.map(function (e) {
        const full = path.join(dir, e.name);
        let size = 0;
        try { size = fs.statSync(full).size; } catch { size = 0; }
        return { name: e.name, dir: e.isDirectory(), bytes: size };
      }).sort(function (x, y) { return y.bytes - x.bytes; });
    });
  helpers.def("learn", "dir", "Absolute path of the learning directory for this project.",
    [{ name: "root" }],
    function (a) { return dirOf(a); });
})();
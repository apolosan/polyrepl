// helpers/watch.js — file snapshots, diffs and bounded waits (no long-lived watchers).
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const crypto = nodeRequire("node:crypto");
  const DEFAULT_WAIT_MS = 5000;

  function entriesOf(paths) {
    const list = Array.isArray(paths) ? paths : [paths];
    return list.filter(function (p) { return typeof p === "string" && p.length > 0; });
  }
  function statOf(target) {
    try {
      const st = fs.statSync(target);
      const out = { mtime_ms: st.mtimeMs, size: st.size, is_dir: st.isDirectory() };
      if (st.isFile()) {
        try { out.hash = crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex").slice(0, 16); }
        catch { out.hash = ""; }
      } else {
        out.hash = "";
      }
      return out;
    } catch { return null; }
  }

  helpers.def("watch", "snapshot", "Map of path -> {mtime_ms, size, hash} for the given paths.",
    [{ name: "paths", type: "array", required: true }],
    function (a) {
      const out = {};
      for (const target of entriesOf(a.paths)) out[target] = statOf(target);
      return out;
    });
  helpers.def("watch", "diff", "Compare two snapshots: {added, removed, changed, unchanged}.",
    [{ name: "before", required: true }, { name: "after", required: true }],
    function (a) {
      const before = a.before && typeof a.before === "object" ? a.before : {};
      const after = a.after && typeof a.after === "object" ? a.after : {};
      const added = [], removed = [], changed = [], unchanged = [];
      for (const key of Object.keys(after)) {
        if (!(key in before) || before[key] === null) added.push(key);
        else if (before[key].hash !== after[key].hash || before[key].size !== after[key].size) changed.push(key);
        else unchanged.push(key);
      }
      for (const key of Object.keys(before)) if (!(key in after)) removed.push(key);
      return { added, removed, changed, unchanged };
    });
  helpers.def("watch", "wait_for", "Poll until a path exists (or disappears). Bounded by timeout_ms.",
    [{ name: "path", required: true }, { name: "timeout_ms", type: "number" }, { name: "poll_ms", type: "number" }, { name: "absent" }],
    async function (a) {
      const timeout = typeof a.timeout_ms === "number" ? a.timeout_ms : DEFAULT_WAIT_MS;
      const poll = typeof a.poll_ms === "number" && a.poll_ms >= 10 ? a.poll_ms : 100;
      const want = a.absent === true ? false : true;
      const deadline = Date.now() + timeout;
      let elapsed = 0;
      while (Date.now() <= deadline) {
        const exists = fs.existsSync(a.path);
        if (exists === want) return { ok: true, exists, waited_ms: elapsed, timed_out: false };
        const step = Math.min(poll, Math.max(1, deadline - Date.now()));
        await new Promise((r) => setTimeout(r, step));
        elapsed = Date.now() - (deadline - timeout);
      }
      return { ok: false, exists: fs.existsSync(a.path), waited_ms: timeout, timed_out: true };
    });
  helpers.def("watch", "newest", "Most recently modified paths under a directory (bounded walk).",
    [{ name: "dir", required: true }, { name: "limit", type: "number" }, { name: "max_entries", type: "number" }],
    function (a) {
      const out = [];
      const cap = typeof a.max_entries === "number" ? a.max_entries : 2000;
      const walk = function (dir, depth) {
        if (out.length >= cap || depth > 8) return;
        let list = [];
        try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of list) {
          if (entry.name === ".git" || entry.name === "node_modules") continue;
          const full = dir + "/" + entry.name;
          if (entry.isDirectory()) walk(full, depth + 1);
          else { const st = statOf(full); if (st) out.push({ path: full, mtime_ms: st.mtime_ms, size: st.size }); }
          if (out.length >= cap) return;
        }
      };
      walk(a.dir, 0);
      const limit = typeof a.limit === "number" ? a.limit : 20;
      return out.sort((x, y) => y.mtime_ms - x.mtime_ms).slice(0, limit);
    });
})();
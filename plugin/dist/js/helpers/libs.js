// helpers/libs.js — library catalog and routing from the project reports. Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");
  const LF = String.fromCharCode(10);

  function rootOf(a) { const raw = helpers.unwrap(a ? a.root : undefined, "root"); return typeof raw === "string" && raw.length > 0 ? raw : process.cwd(); }
  function reportPath(a) { return path.join(rootOf(a), "docs", "LIBRARIES_REPORT.md"); }

  function sectionsOf(md) {
    const out = [];
    let current = null;
    for (const line of String(md).split(LF)) {
      const h = /^(#{1,4})[ ]+(.*)$/.exec(line);
      if (h) {
        current = { level: h[1].length, title: h[2].trim(), body: [] };
        out.push(current);
        continue;
      }
      if (current) current.body.push(line);
    }
    return out.map(function (s) { return ({ level: s.level, title: s.title, text: s.body.join(LF).trim() }); });
  }

  helpers.def("libs", "catalog", "Sections of docs/LIBRARIES_REPORT.md (the package -> library reference).",
    [{ name: "root" }, { name: "max_chars", type: "number" }],
    function (a) {
      let md = "";
      try { md = fs.readFileSync(reportPath(a), "utf8"); }
      catch (e) { return [null, "libs.catalog: cannot read " + reportPath(a) + ": " + String(e && e.message ? e.message : e)]; }
      const max = typeof a.max_chars === "number" && a.max_chars > 0 ? a.max_chars : 400;
      const entries = sectionsOf(md).map(function (s) { return ({ level: s.level, title: s.title, text: s.text.slice(0, max) }); });
      return { path: reportPath(a), entries, count: entries.length };
    });
  helpers.def("libs", "route", "Libraries whose section matches a task description (keyword scoring).",
    [{ name: "task", required: true }, { name: "limit", type: "number" }, { name: "root" }],
    function (a) {
      const task = String(helpers.unwrap(a.task, "task"));
      const words = task.toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length > 2; });
      const entries = helpers.libs.catalog({ root: a.root, max_chars: 1200 });
      if (Array.isArray(entries)) return entries;
      const scored = entries.entries.map(function (s) {
        const haystack = (s.title + " " + s.text).toLowerCase();
        const score = words.reduce(function (acc, w) { return acc + (haystack.includes(w) ? 1 : 0); }, 0);
        return { title: s.title, score, text: s.text.slice(0, 200) };
      }).filter(function (s) { return s.score > 0; });
      const limit = typeof a.limit === "number" && a.limit > 0 ? a.limit : 5;
      return scored.sort(function (x, y) { return y.score - x.score; }).slice(0, limit);
    });
  helpers.def("libs", "status", "libhub provisioning status/state files under .agent/libhub.",
    [{ name: "root" }],
    function (a) {
      const dir = path.join(rootOf(a), ".agent", "libhub");
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return { dir, files: [], empty: true }; }
      const files = entries.map(function (e) {
        const full = path.join(dir, e.name);
        let size = 0;
        try { size = fs.statSync(full).size; } catch { size = 0; }
        return { name: e.name, dir: e.isDirectory(), bytes: size };
      });
      return { dir, files, empty: files.length === 0 };
    });
  helpers.def("libs", "installed", "Node packages declared in package.json (runtime + dev).",
    [{ name: "root" }],
    function (a) {
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(rootOf(a), "package.json"), "utf8"));
        return {
          dependencies: Object.keys(pkg.dependencies || {}),
          dev_dependencies: Object.keys(pkg.devDependencies || {}),
          peer_dependencies: Object.keys(pkg.peerDependencies || {}),
        };
      } catch (e) { return [null, "libs.installed: " + String(e && e.message ? e.message : e)]; }
    });
  helpers.def("libs", "node_modules_probe", "True when a package directory exists in node_modules.",
    [{ name: "name", required: true }, { name: "root" }],
    function (a) {
      const name = String(helpers.unwrap(a.name, "name"));
      return fs.existsSync(path.join(rootOf(a), "node_modules", name));
    });
})();
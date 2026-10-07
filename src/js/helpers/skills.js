// helpers/skills.js — the visible polyrepl-skills bundle (list/describe/read/export/import).
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");

  function rootOf(a) { const raw = helpers.unwrap(a ? a.root : undefined, "root"); return typeof raw === "string" && raw.length > 0 ? raw : process.cwd(); }
  function bundleDir(a) { return path.join(rootOf(a), "polyrepl-skills"); }
  function readJson(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }
  function copyTree(from, to) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name);
      const dst = path.join(to, entry.name);
      if (entry.isDirectory()) copyTree(src, dst);
      else fs.copyFileSync(src, dst);
    }
  }

  helpers.def("skills", "list", "Skills in the visible bundle: id, dir, name, summary.",
    [{ name: "root" }],
    function (a) {
      const dir = bundleDir(a);
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
      const out = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const meta = readJson(path.join(dir, entry.name, "skill.json")) || {};
        out.push({
          id: entry.name,
          dir: path.join(dir, entry.name),
          name: meta.name || entry.name,
          summary: meta.summary || meta.description || "",
          tool: meta.tool || "",
          steps: Array.isArray(meta.steps) ? meta.steps.length : 0,
        });
      }
      return out.sort(function (x, y) { return x.id < y.id ? -1 : 1; });
    });
  helpers.def("skills", "describe", "Full skill metadata (skill.json) plus its file list.",
    [{ name: "id", required: true }, { name: "root" }],
    function (a) {
      const id = String(helpers.unwrap(a.id, "id"));
      const dir = path.join(bundleDir(a), id);
      if (!fs.existsSync(dir)) return [null, "skills.describe: unknown skill \"" + id + "\""];
      const meta = readJson(path.join(dir, "skill.json"));
      if (!meta) return [null, "skills.describe: skill.json missing for \"" + id + "\""];
      return { id, dir, meta, files: fs.readdirSync(dir).sort() };
    });
  helpers.def("skills", "read", "Read one file of a skill (default skill.py).",
    [{ name: "id", required: true }, { name: "file" }, { name: "root" }],
    function (a) {
      const id = String(helpers.unwrap(a.id, "id"));
      const file = a.file || "skill.py";
      const target = path.join(bundleDir(a), id, file);
      try { return [fs.readFileSync(target, "utf8"), null]; }
      catch (e) { return [null, "skills.read: " + String(e && e.message ? e.message : e)]; }
    });
  helpers.def("skills", "index", "The bundle index.json (or a generated summary when absent).",
    [{ name: "root" }],
    function (a) {
      const idx = readJson(path.join(bundleDir(a), "index.json"));
      if (idx) return idx;
      return { generated: true, skills: helpers.skills.list(a).map(function (s) { return ({ id: s.id, name: s.name }); }) };
    });
  helpers.def("skills", "search", "Skills whose id, name or summary match the query.",
    [{ name: "query", required: true }, { name: "root" }],
    function (a) {
      const q = String(helpers.unwrap(a.query, "query")).toLowerCase();
      return helpers.skills.list(a).filter(function (s) {
        return (s.id + " " + s.name + " " + s.summary).toLowerCase().includes(q);
      });
    });
  helpers.def("skills", "export", "Copy the bundle to another directory. Returns [target, error].",
    [{ name: "path", required: true }, { name: "root" }],
    function (a) {
      const target = String(helpers.unwrap(a.path, "path"));
      try { copyTree(bundleDir(a), target); return [target, null]; }
      catch (e) { return [null, "skills.export: " + String(e && e.message ? e.message : e)]; }
    });
  helpers.def("skills", "import", "Copy an external bundle into this project. Returns [count, error].",
    [{ name: "path", required: true }, { name: "root" }],
    function (a) {
      const source = String(helpers.unwrap(a.path, "path"));
      if (!fs.existsSync(source)) return [null, "skills.import: source not found: " + source];
      try { copyTree(source, bundleDir(a)); return [{ imported_from: source, skills: helpers.skills.list(a).length }, null]; }
      catch (e) { return [null, "skills.import: " + String(e && e.message ? e.message : e)]; }
    });
})();
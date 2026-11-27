// helpers/fs.js — uses globalThis.require (set up by bridge.mjs at startup).
// Mirrors src/lua/helpers/fs.lua: read_file returns a `[content, error]` tuple, write_file a bool
// (callers destructure the tuple). exists/ls/mkdir_p return raw booleans/arrays.
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");

  helpers.def("fs", "read_file", "Read a UTF-8 text file. Returns [content, error] tuple.",
    [{ name: "path", type: "string", required: true }],
    function (a) {
      try {
        return [fs.readFileSync(a.path, "utf8"), null];
      } catch (e) {
        return [null, String(e && e.message ? e.message : e)];
      }
    });

  // fs.mkdirSync({recursive:true}) loops FOREVER when an existing ancestor is read-only (/proc, /sys,
  // a read-only mount). Walk up to the first existing dir and create the rest one level at a time.
  function makeParents(dir) {
    const missing = [];
    let cur = dir;
    while (cur && !fs.existsSync(cur)) {
      missing.push(cur);
      const up = path.dirname(cur);
      if (up === cur) break;
      cur = up;
    }
    for (let i = missing.length - 1; i >= 0; i--) fs.mkdirSync(missing[i]);
  }

  helpers.def("fs", "write_file", "Write a UTF-8 text file (parents created). Returns true, or false on failure.",
    [{ name: "path", type: "string", required: true }, { name: "text", type: "string", required: true }],
    function (a) {
      try {
        makeParents(path.dirname(a.path));
        fs.writeFileSync(a.path, a.text, "utf8");
        return true;
      } catch (e) {
        // RF-HLP-CORE-05: the bool cannot carry the reason; stderr can, so a failed write is never silent.
        console.error("fs.write_file: " + (e && e.message ? e.message : String(e)));
        return false;
      }
    });

  helpers.def("fs", "exists", "True if a path exists on disk.",
    [{ name: "path", type: "string", required: true }],
    function (a) {
      try { return fs.existsSync(a.path); } catch { return false; }
    });

  helpers.def("fs", "ls", "Sorted list of file names in a directory (empty list if missing).",
    [{ name: "path", type: "string", required: true }],
    function (a) {
      try { return fs.readdirSync(a.path).sort(); } catch { return []; }
    });

  helpers.def("fs", "mkdir_p", "Create a directory recursively. Returns true.",
    [{ name: "path", type: "string", required: true }],
    function (a) {
      try { fs.mkdirSync(a.path, { recursive: true }); return true; }
      catch (e) { throw new Error(String(e && e.message ? e.message : e)); }
    });
})();

// helpers/fs.js — uses globalThis.require (set up by bridge.mjs at startup).
// Mirrors src/lua/helpers/fs.lua: read_file/write_file return `[content, error]`
// tuples (callers destructure). exists/ls/mkdir_p return raw booleans/arrays.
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

  helpers.def("fs", "write_file", "Write a UTF-8 text file. Returns true on success.",
    [{ name: "path", type: "string", required: true }, { name: "text", type: "string", required: true }],
    function (a) {
      try {
        fs.writeFileSync(a.path, a.text, "utf8");
        return true;
      } catch (e) {
        throw new Error(String(e && e.message ? e.message : e));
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

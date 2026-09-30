(function () {
  const helpers = globalThis.helpers;
  const path = globalThis.require("node:path");

  helpers.def("path", "join", "Join parts and normalize separators.",
    [{ name: "parts", type: "object", required: true }],
    function (a) { return path.join(...(a.parts || [])); });

  helpers.def("path", "basename", "Last component of a path.",
    [{ name: "path", type: "string", required: true }],
    function (a) { return path.basename(a.path); });

  helpers.def("path", "dirname", "Directory part of a path.",
    [{ name: "path", type: "string", required: true }],
    function (a) { return path.dirname(a.path); });

  helpers.def("path", "is_absolute", "True when the path starts with '/'.",
    [{ name: "path", type: "string", required: true }],
    function (a) { return path.isAbsolute(a.path); });

  helpers.def("path", "resolve", "Resolve a path to absolute.",
    [{ name: "path", type: "string", required: true }],
    function (a) { return path.resolve(a.path); });
})();

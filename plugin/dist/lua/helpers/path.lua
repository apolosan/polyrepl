-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- path
helpers.def("path", "join", "Join path parts with '/'.", {
  { name = "parts", type = "table", required = true },
}, function(a)
  return (table.concat(a.parts, "/"):gsub("/+", "/"))
end)

helpers.def("path", "is_absolute", "True when the path starts with '/'.", {
  { name = "path", type = "string", required = true },
}, function(a)
  return a.path:match("^/") ~= nil
end)

helpers.def("path", "basename", "Last component of a path.", {
  { name = "path", type = "string", required = true },
}, function(a)
  return (a.path:match("([^/]+)/*$") or a.path)
end)

helpers.def("path", "dirname", "Directory part of a path.", {
  { name = "path", type = "string", required = true },
}, function(a)
  local d = a.path:match("^(.*)/[^/]+$")
  return d or "."
end)

helpers.def("path", "root", "Absolute project root injected by the session.", {}, function()
  return U.root_path()
end)

helpers.def("path", "resolve", "Resolve a path to absolute (relative paths resolve under the project root).", {
  { name = "path", type = "string", required = true },
}, function(a)
  return U.resolve_path(a.path)
end)


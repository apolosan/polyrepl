-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- vcs
helpers.def("vcs", "jj", "Run a jj command in the project root: returns (stdout, exit_code).", {
  { name = "args", type = "string", required = true, desc = "jj arguments, e.g. 'st' or 'diff'" },
  { name = "cwd", type = "string", desc = "working directory (default project root)" },
}, function(a)
  return _G.sh.run("cd " .. U.shell_quote(a.cwd or U.root_path()) .. " && jj " .. a.args)
end)

helpers.def("vcs", "status", "jj status (working copy changes).", {}, function()
  return _G.sh.run("cd " .. U.shell_quote(U.root_path()) .. " && jj st")
end)

helpers.def("vcs", "diff", "jj diff with an optional file path.", {
  { name = "path", type = "string", desc = "restrict diff to a path" },
}, function(a)
  local extra = a.path and (" " .. U.shell_quote(a.path)) or ""
  return _G.sh.run("cd " .. U.shell_quote(U.root_path()) .. " && jj diff" .. extra)
end)

helpers.def("vcs", "log", "jj log with an optional limit.", {
  { name = "n", type = "number", desc = "number of commits (default 10)" },
}, function(a)
  return _G.sh.run("cd " .. U.shell_quote(U.root_path()) .. " && jj log -l " .. math.floor(a.n or 10))
end)


-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- fs
helpers.def("fs", "read_file", "Read a file. Options: head=n (first N lines) or tail=n (last N lines).", {
  { name = "path", type = "string", required = true, desc = "absolute path or relative to project root" },
  { name = "head", type = "number", desc = "first N lines only" },
  { name = "tail", type = "number", desc = "last N lines only" },
}, function(a)
  local p = U.resolve_path(a.path)
  local f = io.open(p, "rb")
  if not f then return nil, "cannot open file: " .. p end
  local content = f:read("a")
  f:close()
  if a.head or a.tail then
    local lines = U.split_lines(content)
    if a.head then
      local n = math.min(a.head, #lines)
      return table.concat(lines, "\n", 1, n), nil
    end
    local n = math.min(a.tail, #lines)
    return table.concat(lines, "\n", #lines - n + 1, #lines), nil
  end
  return content, nil
end)

helpers.def("fs", "write_file", "Write content to a file (creates parent dirs). Returns true.", {
  { name = "path", type = "string", required = true },
  { name = "content", type = "string", required = true },
}, function(a)
  local p = U.resolve_path(a.path)
  local dir = p:match("^(.*)/[^/]+$")
  if dir and dir ~= "" then
    local _, code = _G.sh.run("mkdir -p " .. U.shell_quote(dir))
    if code ~= 0 then return nil, "cannot create parent dir: " .. dir end
  end
  local f = io.open(p, "wb")
  if not f then return nil, "cannot write file: " .. p end
  f:write(a.content)
  f:close()
  return true, nil
end)

helpers.def("fs", "append_file", "Append content to a file (creates if missing). Returns true.", {
  { name = "path", type = "string", required = true },
  { name = "content", type = "string", required = true },
}, function(a)
  local p = U.resolve_path(a.path)
  local f = io.open(p, "ab")
  if not f then return nil, "cannot append to file: " .. p end
  f:write(a.content)
  f:close()
  return true, nil
end)

helpers.def("fs", "exists", "True when the path exists (file or dir).", {
  { name = "path", type = "string", required = true },
}, function(a)
  local p = U.resolve_path(a.path)
  return (os.rename(p, p) ~= nil), nil
end)

helpers.def("fs", "is_file", "True when the path is a regular file.", {
  { name = "path", type = "string", required = true },
}, function(a)
  local _, code = _G.sh.run("test -f " .. U.shell_quote(U.resolve_path(a.path)))
  return code == 0, nil
end)

helpers.def("fs", "is_dir", "True when the path is a directory.", {
  { name = "path", type = "string", required = true },
}, function(a)
  local _, code = _G.sh.run("test -d " .. U.shell_quote(U.resolve_path(a.path)))
  return code == 0, nil
end)

helpers.def("fs", "mkdir_p", "Create a directory and its parents. Returns true.", {
  { name = "path", type = "string", required = true },
}, function(a)
  local _, code = _G.sh.run("mkdir -p " .. U.shell_quote(U.resolve_path(a.path)))
  if code ~= 0 then return nil, "mkdir failed for: " .. a.path end
  return true, nil
end)

helpers.def("fs", "ls", "List directory entries (names only).", {
  { name = "path", type = "string", required = true },
}, function(a)
  local out, code = _G.sh.run("ls -1A " .. U.shell_quote(U.resolve_path(a.path)))
  if code ~= 0 then return nil, "ls failed for: " .. a.path end
  local entries = U.split_lines(out)
  if #entries == 1 and entries[1] == "" then return {}, nil end
  return entries, nil
end)

helpers.def("fs", "find", "Recursively list files under dir matching a Lua pattern on the full path.", {
  { name = "path", type = "string", required = true, desc = "directory (must be inside project root)" },
  { name = "pattern", type = "string", required = true, desc = "Lua pattern, e.g. '%.md$'" },
}, function(a)
  local d = U.resolve_path(a.path)
  if not U.inside_root(d) then return nil, "fs.find only searches inside the project root" end
  local out, code = _G.sh.run("find " .. U.shell_quote(d) .. " -type f")
  if code ~= 0 then return nil, "find failed for: " .. a.path end
  local res = {}
  for _, line in ipairs(U.split_lines(out)) do
    if line ~= "" and line:find(a.pattern) then res[#res + 1] = line end
  end
  return res, nil
end)

helpers.def("fs", "stat", "File stats: { size (bytes), mtime (epoch seconds) }.", {
  { name = "path", type = "string", required = true },
}, function(a)
  local p = U.resolve_path(a.path)
  local f = io.open(p, "rb")
  if not f then return nil, "cannot stat file: " .. p end
  local size = f:seek("end")
  f:close()
  local mout, _ = _G.sh.run("stat -c %Y " .. U.shell_quote(p))
  local mtime = tonumber(mout)
  return { size = size, mtime = mtime }, nil
end)

helpers.def("fs", "count_lines", "Count newline-terminated lines in a file.", {
  { name = "path", type = "string", required = true },
}, function(a)
  local p = U.resolve_path(a.path)
  local f = io.open(p, "rb")
  if not f then return nil, "cannot open file: " .. p end
  local content = f:read("a")
  f:close()
  return select(2, content:gsub("\n", "\n")), nil
end)

helpers.def("fs", "rm", "Delete a FILE (security guard: only inside the project root).", {
  { name = "path", type = "string", required = true },
}, function(a)
  local p = U.resolve_path(a.path)
  if not U.inside_root(p) then return nil, "refusing to delete outside the project root: " .. p end
  local ok, err = os.remove(p)
  if not ok then return nil, "cannot remove: " .. tostring(err) end
  return true, nil
end)

helpers.def("fs", "rmdir", "Remove an EMPTY directory (security guard: only inside the project root).", {
  { name = "path", type = "string", required = true },
}, function(a)
  local p = U.resolve_path(a.path)
  if not U.inside_root(p) then return nil, "refusing to remove outside the project root: " .. p end
  local _, code = _G.sh.run("rmdir " .. U.shell_quote(p))
  if code ~= 0 then return nil, "rmdir failed (directory must be empty): " .. p end
  return true, nil
end)

helpers.def("fs", "temp", "Return a unique temp file path.", {}, function()
  return os.tmpname(), nil
end)


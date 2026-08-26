-- <category> helpers (RF-64) — system insight. Pure Lua except documented spawns
-- (lockfile/disk_usage use the sh transport; registered in docs/HELPERS_TO_MODIFY.md).
local helpers = _G.helpers

helpers.def("sys", "lockfile", "Create an advisory lock (mkdir-based) in .agent/locks; nil+err when held.", {
  { name = "name", type = "string", required = true },
}, function(a)
  local root = HELPERS_UTIL.root_path() or "."
  local locks = root .. "/.agent/locks"
  local dir = locks .. "/" .. tostring(a.name):gsub("[^%w_%-%.]", "_")
  local _, code = _G.sh.run("mkdir -p " .. HELPERS_UTIL.shell_quote(locks))
  if code ~= 0 then return nil, "sys.lockfile: cannot create locks dir" end
  local _, code2 = _G.sh.run("mkdir " .. HELPERS_UTIL.shell_quote(dir) .. " 2>/dev/null")
  if code2 ~= 0 then return nil, "sys.lockfile: already locked: " .. tostring(a.name) end
  return true
end)

helpers.def("sys", "unlockfile", "Remove an advisory lock.", {
  { name = "name", type = "string", required = true },
}, function(a)
  local root = HELPERS_UTIL.root_path() or "."
  local dir = root .. "/.agent/locks/" .. tostring(a.name):gsub("[^%w_%-%.]", "_")
  local _, code = _G.sh.run("rmdir " .. HELPERS_UTIL.shell_quote(dir) .. " 2>/dev/null")
  return code == 0
end)

helpers.def("sys", "loadavg", "Load averages {1m, 5m, 15m} from /proc/loadavg (nil when absent).", {}, function()
  local f = io.open("/proc/loadavg", "r")
  if not f then return nil end
  local s = f:read("*l")
  f:close()
  local a, b, c = s:match("([%d%.]+)%s+([%d%.]+)%s+([%d%.]+)")
  if not a then return nil end
  return { tonumber(a), tonumber(b), tonumber(c) }
end)

helpers.def("sys", "uptime", "System uptime in seconds from /proc/uptime (nil when absent).", {}, function()
  local f = io.open("/proc/uptime", "r")
  if not f then return nil end
  local s = f:read("*l")
  f:close()
  local up = s:match("^([%d%.]+)")
  return up and tonumber(up) or nil
end)

helpers.def("sys", "disk_usage", "Disk usage {total, used, free} KB for a path (via df; registered spawn).", {
  { name = "path", type = "string", required = true },
}, function(a)
  local out, code = _G.sh.run("df -Pk " .. HELPERS_UTIL.shell_quote(tostring(a.path)))
  if code ~= 0 then return nil, "sys.disk_usage: df failed" end
  local line = out:match("\n([^\n]+)")
  if not line then return nil, "sys.disk_usage: no df output" end
  local total, used, free = line:match("(%d+)%s+(%d+)%s+(%d+)")
  if not total then return nil, "sys.disk_usage: unparsed df line" end
  return { total = tonumber(total), used = tonumber(used), free = tonumber(free) }
end)

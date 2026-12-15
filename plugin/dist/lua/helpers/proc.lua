-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- proc
helpers.def("proc", "start", "Start a background process: returns the numeric pid.", {
  { name = "cmd", type = "string", required = true, desc = "shell command line" },
  { name = "outfile", type = "string", desc = "stdout/stderr destination (default temp file)" },
}, function(a)
  local out = a.outfile and U.resolve_path(a.outfile) or os.tmpname()
  local line, code = _G.sh.run("nohup sh -c " .. U.shell_quote(a.cmd) .. " > " .. U.shell_quote(out) .. " 2>&1 & echo $!")
  if code ~= 0 then return nil, "proc.start failed (exit " .. code .. ")" end
  local pid = tonumber(line)
  if not pid then return nil, "proc.start produced no pid: " .. (line or "") end
  return pid
end)

helpers.def("proc", "is_alive", "True when the pid exists.", {
  { name = "pid", type = "number", required = true },
}, function(a)
  local _, code = _G.sh.run("kill -0 " .. a.pid .. " 2>/dev/null")
  return code == 0
end)

helpers.def("proc", "kill", "Send a signal to a process (default TERM). Returns true.", {
  { name = "pid", type = "number", required = true },
  { name = "sig", type = "string", desc = "signal name/number (default 'TERM')" },
}, function(a)
  local _, code = _G.sh.run("kill -" .. (a.sig or "TERM") .. " " .. a.pid .. " 2>&1")
  if code ~= 0 then return nil, "kill failed for pid " .. a.pid end
  return true
end)

helpers.def("proc", "list", "Snapshot of running processes: {pid, comm, cmd}[]. Requires ps.", {
  { name = "filter", type = "string", desc = "optional Lua pattern matched against cmd" },
}, function(a)
  local out, code = _G.sh.run("ps -eo pid=,comm=,args=")
  if code ~= 0 then return nil, "proc.list requires 'ps' (exit " .. code .. ")" end
  local procs = {}
  for line in out:gmatch("[^\n]+") do
    local pid, comm, cmd = line:match("%s*(%d+)%s+(%S+)%s+(.*)$")
    if pid then
      if not a.filter or cmd:find(a.filter) then
        procs[#procs + 1] = { pid = tonumber(pid), comm = comm, cmd = cmd }
      end
    end
  end
  return procs
end)

helpers.def("proc", "wait", "Poll until the pid exits or the timeout expires: (true, nil) or (nil, 'timeout').", {
  { name = "pid", type = "number", required = true },
  { name = "timeout_s", type = "number", desc = "seconds (default 30)" },
}, function(a)
  local deadline = os.time() + math.floor(a.timeout_s or 30)
  while os.time() < deadline do
    if not _G.proc.is_alive(a.pid) then return true end
    _G.proc.sleep_ms(50)
  end
  return nil, "timeout waiting for pid " .. a.pid
end)

helpers.def("proc", "sleep_ms", "Sleep for N milliseconds (bounded 1..60000).", {
  { name = "ms", type = "number", required = true },
}, function(a)
  return _G.time.sleep_ms(a.ms)
end)

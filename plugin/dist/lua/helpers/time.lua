-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- time
helpers.def("time", "now", "Current UTC time as ISO-8601 string.", {}, function()
  return os.date("!%Y-%m-%dT%H:%M:%SZ")
end)

helpers.def("time", "timer", "Returns a closure; each call returns elapsed seconds since creation.", {}, function()
  local t0 = os.clock()
  return function() return os.clock() - t0 end
end)

helpers.def("time", "sleep_ms", "Sleep for N milliseconds (bounded 1..60000).", {
  { name = "ms", type = "number", required = true },
}, function(a)
  local ms = math.max(1, math.min(math.floor(a.ms), 60000))
  _G.sh.run(string.format("sleep %g", ms / 1000))
  return true
end)


-- <category> helpers (RF-64) — micro benchmarks. Pure Lua stdlib.
local helpers = _G.helpers

helpers.def("bench", "median", "Median of n executions of fn in milliseconds.", {
  { name = "fn", type = "function", required = true },
  { name = "n", type = "number", desc = "runs (default 5)" },
}, function(a)
  local n = math.max(1, math.floor(a.n or 5))
  local times = {}
  for i = 1, n do
    local t0 = os.clock()
    a.fn()
    times[i] = (os.clock() - t0) * 1000
  end
  table.sort(times)
  local mid = math.floor((#times + 1) / 2)
  local med = #times % 2 == 1 and times[mid] or ((times[mid] or 0) + (times[mid + 1] or 0)) / 2
  return med
end)

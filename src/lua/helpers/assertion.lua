-- <category> helpers (RF-64) — in-REPL assertion toolkit. Pure Lua stdlib.
local helpers = _G.helpers

local function deep_equal(a, b)
  if type(a) ~= type(b) then return false end
  if type(a) ~= "table" then return a == b end
  local seen = {}
  for k, v in pairs(a) do
    if not deep_equal(v, b[k]) then return false end
    seen[k] = true
  end
  for k in pairs(b) do
    if not seen[k] then return false end
  end
  return true
end

helpers.def("assertion", "deep_equal", "Deep structural equality of two values (tables, lists, scalars).", {
  { name = "left", type = "any", required = true },
  { name = "right", type = "any", required = true },
}, function(x) return deep_equal(x.left, x.right) end)

helpers.def("assertion", "approx", "Approximate numeric equality within eps (default 1e-9).", {
  { name = "a", type = "number", required = true },
  { name = "b", type = "number", required = true },
  { name = "eps", type = "number", desc = "tolerance" },
}, function(x)
  local eps = x.eps or 1e-9
  return math.abs(x.a - x.b) <= eps
end)

helpers.def("assertion", "throws", "True when fn errors (optionally matching pattern).", {
  { name = "fn", type = "function", required = true },
  { name = "pattern", type = "string", desc = "error text pattern" },
}, function(x)
  local ok, err = pcall(x.fn)
  if ok then return false end
  if x.pattern then return tostring(err):find(x.pattern, 1, true) ~= nil end
  return true
end)

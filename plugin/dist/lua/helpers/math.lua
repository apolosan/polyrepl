-- <category> helpers (RF-60) — numerics. Pure Lua stdlib.
local helpers = _G.helpers
local MASK32 = 0xFFFFFFFF

helpers.def("math", "stats", "Descriptive stats {mean, median, stddev, p50, n} of a numeric list.", {
  { name = "t", type = "table", required = true },
}, function(a)
  local t = {}
  for _, v in ipairs(a.t or {}) do t[#t + 1] = tonumber(v) end
  if #t == 0 then return nil, "math.stats: empty list" end
  local sum = 0
  for _, v in ipairs(t) do sum = sum + v end
  local mean = sum / #t
  table.sort(t)
  local mid = math.floor((#t + 1) / 2)
  local median = #t % 2 == 1 and t[mid] or ((t[mid] or 0) + (t[mid + 1] or 0)) / 2
  local sq = 0
  for _, v in ipairs(t) do sq = sq + (v - mean) ^ 2 end
  return { mean = mean, median = median, stddev = math.sqrt(sq / #t), p50 = median, n = #t }
end)

helpers.def("math", "hash_djb2", "djb2 32-bit hash of a string (stable across calls).", {
  { name = "s", type = "string", required = true },
}, function(a)
  local h = 5381
  for i = 1, #(a.s) do
    h = (h * 33 + a.s:byte(i)) & MASK32
  end
  return h
end)

helpers.def("math", "hash_fnv1a", "FNV-1a 32-bit hash of a string (stable across calls).", {
  { name = "s", type = "string", required = true },
}, function(a)
  local h = 2166136261
  for i = 1, #(a.s) do
    h = ((h ~ a.s:byte(i)) * 16777619) & MASK32
  end
  return h
end)

helpers.def("math", "lerp", "Linear interpolation a + (b - a) * t.", {
  { name = "a", type = "number", required = true },
  { name = "b", type = "number", required = true },
  { name = "t", type = "number", required = true },
}, function(x) return x.a + (x.b - x.a) * x.t end)

helpers.def("math", "bucketize", "Floor value / size (0-based bucket index).", {
  { name = "v", type = "number", required = true },
  { name = "size", type = "number", required = true },
}, function(x)
  if x.size <= 0 then return nil, "math.bucketize: size must be > 0" end
  return math.floor(x.v / x.size)
end)

helpers.def("math", "semver_compare", "Compare semantic versions: -1 (a<b), 0, 1 (a>b).", {
  { name = "a", type = "string", required = true },
  { name = "b", type = "string", required = true },
}, function(x)
  local function parts(s)
    local out = {}
    for p in tostring(s):gmatch("%d+") do out[#out + 1] = tonumber(p) end
    return out
  end
  local pa, pb = parts(x.a), parts(x.b)
  for i = 1, math.max(#pa, #pb) do
    local va = pa[i] or 0
    local vb = pb[i] or 0
    if va < vb then return -1 end
    if va > vb then return 1 end
  end
  return 0
end)

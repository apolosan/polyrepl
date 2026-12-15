-- <category> helpers (RF-57..RF-58) — loaded by src/lua/helpers.lua
-- Pure Lua: all randomness comes from the crypto entropy core (crypto.random_bytes
-- over /dev/urandom) — never math.random. RFC 9562 UUID v4, rejection-sampled
-- integers, hex tokens, Fisher-Yates shuffle, weighted pick, subset, reservoir.
local helpers = _G.helpers

local function u32()
  local b = _G.crypto.random_bytes(4)
  return b:byte(1) * 16777216 + b:byte(2) * 65536 + b:byte(3) * 256 + b:byte(4)
end

helpers.def("random", "secure_int", "Uniform integer in [0, max) from the entropy core (rejection sampling; max <= 2^31).", {
  { name = "max", type = "number", required = true },
}, function(a)
  local max = math.floor(a.max or 1)
  if max <= 0 then return nil, "random.secure_int: max must be > 0" end
  if max > 2147483648 then return nil, "random.secure_int: max too large (<= 2^31)" end
  if max == 1 then return 0 end
  local limit = 4294967296
  local threshold = limit - (limit % max)
  while true do
    local v = u32()
    if v < threshold then return v % max end
  end
end)

helpers.def("random", "uuid4", "RFC 9562 UUID v4 (version 4, variant bits set) from entropy bytes.", {}, function()
  local b = _G.crypto.random_bytes(16)
  b = b:sub(1, 6) .. string.char(b:byte(7) & 0x0f | 0x40) .. b:sub(8, 8) .. string.char(b:byte(9) & 0x3f | 0x80) .. b:sub(10)
  local out = {}
  for i = 1, 16 do out[#out + 1] = string.format("%02x", b:byte(i)) end
  local hex = table.concat(out)
  return hex:sub(1, 8) .. "-" .. hex:sub(9, 12) .. "-" .. hex:sub(13, 16) .. "-" .. hex:sub(17, 20) .. "-" .. hex:sub(21, 32)
end)

helpers.def("random", "token", "Random hex token of n bytes (2n hex chars) from the entropy core.", {
  { name = "bytes", type = "number", required = true, desc = "byte length (1..1024)" },
}, function(a)
  local n = math.floor(a.bytes or 16)
  if n < 1 or n > 1024 then return nil, "random.token: bytes out of range (1..1024)" end
  local b = _G.crypto.random_bytes(n)
  local out = {}
  for i = 1, n do out[#out + 1] = string.format("%02x", b:byte(i)) end
  return table.concat(out)
end)

helpers.def("random", "shuffle", "Fisher-Yates shuffle of a list using the entropy core (returns a new list).", {
  { name = "t", type = "table", required = true },
}, function(a)
  local t = {}
  for i = 1, #(a.t or {}) do t[i] = a.t[i] end
  for i = #t, 2, -1 do
    local j = _G.random.secure_int(i) + 1
    t[i], t[j] = t[j], t[i]
  end
  return t
end)

helpers.def("random", "weighted_pick", "Pick one item with probability proportional to its weight (entropy core).", {
  { name = "items", type = "table", required = true },
  { name = "weights", type = "table", required = true, desc = "parallel weight list (>= 0)" },
}, function(a)
  local items, weights = a.items or {}, a.weights or {}
  local total = 0
  for i = 1, #items do
    local w = tonumber(weights[i]) or 0
    if w < 0 then return nil, "random.weighted_pick: negative weight" end
    total = total + w
  end
  if total <= 0 then return nil, "random.weighted_pick: total weight must be > 0" end
  local r = u32() / 4294967296 * total
  local acc = 0
  for i = 1, #items do
    acc = acc + (tonumber(weights[i]) or 0)
    if r < acc then return items[i] end
  end
  return items[#items]
end)

helpers.def("random", "subset", "Uniform k-subset of a list (entropy core; k <= list length).", {
  { name = "t", type = "table", required = true },
  { name = "k", type = "number", required = true },
}, function(a)
  local t = a.t or {}
  local k = math.min(math.floor(a.k or 1), #t)
  local s = _G.random.shuffle(t)
  local out = {}
  for i = 1, k do out[i] = s[i] end
  return out
end)

helpers.def("random", "reservoir", "Uniform sample of k indices in [1, n] without replacement (streaming-friendly; k << n).", {
  { name = "n", type = "number", required = true, desc = "stream length" },
  { name = "k", type = "number", required = true, desc = "sample size" },
}, function(a)
  local n = math.floor(a.n or 0)
  local k = math.floor(a.k or 1)
  if n < 0 then return nil, "random.reservoir: n must be >= 0" end
  if k < 1 then return nil, "random.reservoir: k must be >= 1" end
  if k > n then return nil, "random.reservoir: k must be <= n" end
  local seen = {}
  local out = {}
  local tries = 0
  local max_tries = k * 20 + 100
  while #out < k and tries < max_tries do
    tries = tries + 1
    local idx = _G.random.secure_int(n) + 1
    if not seen[idx] then
      seen[idx] = true
      out[#out + 1] = idx
    end
  end
  if #out < k then return nil, "random.reservoir: could not sample k distinct indices" end
  table.sort(out)
  return out
end)

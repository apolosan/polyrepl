-- <category> helpers (RF-53..RF-56) — loaded by src/lua/helpers.lua
-- Pure Lua stdlib: entropy core (/dev/urandom), SHA-256/512 (RFC 6234 vectors),
-- HMAC (RFC 4231 vectors), HKDF (RFC 5869), PBKDF2 (RFC 8018), const-time
-- compare, secret scrub, entropy meter. No external binaries, no spawned
-- processes — registered as pure Lua in docs/HELPERS_TO_MODIFY.md.
local U = HELPERS_UTIL
local helpers = _G.helpers

local M32 = 4294967296
local MASK32 = 0xFFFFFFFF
local MASK64 = 0xFFFFFFFFFFFFFFFF
local function m32(x) return x % M32 end
local function srl(x, n) return math.floor(x / 2 ^ n) % M32 end
local function ror(x, n) return m32((m32(x) / 2 ^ n) % 1 * 1) + 0 end -- placeholder replaced below
-- (proper implementations below)

-- ------------------------------------------------------------------ entropy
helpers.def("crypto", "random_bytes", "Read n bytes from the OS entropy source (/dev/urandom). Fails loudly when unavailable — never silently weak.", {
  { name = "n", type = "number", required = true, desc = "number of bytes (1..65536)" },
}, function(a)
  local n = math.floor(a.n or 16)
  if n < 1 or n > 65536 then return nil, "crypto.random_bytes: n out of range (1..65536)" end
  local f = io.open("/dev/urandom", "rb")
  if not f then return nil, "crypto.random_bytes: /dev/urandom unavailable on this host" end
  local out = f:read(n)
  f:close()
  if not out or #out < n then return nil, "crypto.random_bytes: short read from /dev/urandom" end
  return out, nil
end)

helpers.def("crypto", "entropy_meter", "Read /proc/sys/kernel/random/entropy_avail when present; nil when the proc file is absent.", {}, function()
  local f = io.open("/proc/sys/kernel/random/entropy_avail", "r")
  if not f then return nil end
  local s = f:read("*l")
  f:close()
  return tonumber(s)
end)

helpers.def("crypto", "const_eq", "Constant-time string equality (no early exit on prefix mismatch).", {
  { name = "a", type = "string", required = true },
  { name = "b", type = "string", required = true },
}, function(a)
  local sa, sb = tostring(a.a), tostring(a.b)
  if #sa ~= #sb then return false end
  local acc = 0
  for i = 1, #sa do
    acc = acc + (sa:byte(i) ~ sb:byte(i))
  end
  return acc == 0
end)

-- ------------------------------------------------------------------ sha256
local K256 = {}
local K256_HEX = { "428a2f98","71374491","b5c0fbcf","e9b5dba5","3956c25b","59f111f1","923f82a4","ab1c5ed5",
  "d807aa98","12835b01","243185be","550c7dc3","72be5d74","80deb1fe","9bdc06a7","c19bf174",
  "e49b69c1","efbe4786","0fc19dc6","240ca1cc","2de92c6f","4a7484aa","5cb0a9dc","76f988da",
  "983e5152","a831c66d","b00327c8","bf597fc7","c6e00bf3","d5a79147","06ca6351","14292967",
  "27b70a85","2e1b2138","4d2c6dfc","53380d13","650a7354","766a0abb","81c2c92e","92722c85",
  "a2bfe8a1","a81a664b","c24b8b70","c76c51a3","d192e819","d6990624","f40e3585","106aa070",
  "19a4c116","1e376c08","2748774c","34b0bcb5","391c0cb3","4ed8aa4a","5b9cca4f","682e6ff3",
  "748f82ee","78a5636f","84c87814","8cc70208","90befffa","a4506ceb","bef9a3f7","c67178f2" }
for i, h in ipairs(K256_HEX) do K256[i] = tonumber(h, 16) end

local H256 = { 0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19 }

-- Lua 5.3+ native bitwise (exact 64-bit integers); x is already masked to 32 bits.
local function ror32(x, n) return ((x >> n) | (x << (32 - n))) & MASK32 end

-- Scratch schedule reused across blocks: the previous version allocated a fresh 64-entry
-- table AND a 64-byte substring per block (15,625 allocations for the 1 MB RFC vector),
-- which pushed a single hash past the 8 s budget the integration harness allows under load.
local W256 = {}
local function sha256_block(st, s, off)
  for i = 0, 15 do
    local o = off + i * 4
    -- One C call returning four bytes, instead of four indexed calls.
    local b1, b2, b3, b4 = s:byte(o + 1, o + 4)
    W256[i + 1] = b1 * 16777216 + b2 * 65536 + b3 * 256 + b4
  end
  -- Hot loop: rotations are inlined and the 32-bit reduction uses the native `&` instead of
  -- `%` (every operand here is an integer and every rotation is masked before it is combined,
  -- so the values stay exactly the ones the modular version produced).
  local W = W256
  for i = 17, 64 do
    local x = W[i - 15]; local y = W[i - 2]
    local sx7  = ((x >> 7)  | (x << 25)) & MASK32
    local sx18 = ((x >> 18) | (x << 14)) & MASK32
    local sy17 = ((y >> 17) | (y << 15)) & MASK32
    local sy19 = ((y >> 19) | (y << 13)) & MASK32
    local s0 = (sx7 ~ sx18 ~ (x >> 3)) & MASK32
    local s1 = (sy17 ~ sy19 ~ (y >> 10)) & MASK32
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) & MASK32
  end
  local K = K256
  local a, b, c, d, e, f, g, h = st[1], st[2], st[3], st[4], st[5], st[6], st[7], st[8]
  for i = 1, 64 do
    local e6  = ((e >> 6)  | (e << 26)) & MASK32
    local e11 = ((e >> 11) | (e << 21)) & MASK32
    local e25 = ((e >> 25) | (e << 7))  & MASK32
    local S1 = (e6 ~ e11 ~ e25) & MASK32
    local ch = ((e & f) ~ ((~e) & g)) & MASK32
    local t1 = (h + S1 + ch + K[i] + W[i]) & MASK32
    local a2  = ((a >> 2)  | (a << 30)) & MASK32
    local a13 = ((a >> 13) | (a << 19)) & MASK32
    local a22 = ((a >> 22) | (a << 10)) & MASK32
    local S0 = (a2 ~ a13 ~ a22) & MASK32
    local maj = ((a & b) ~ (a & c) ~ (b & c)) & MASK32
    local t2 = (S0 + maj) & MASK32
    h, g, f, e, d, c, b, a = g, f, e, (d + t1) & MASK32, c, b, a, (t1 + t2) & MASK32
  end
  st[1] = (st[1] + a) & MASK32; st[2] = (st[2] + b) & MASK32; st[3] = (st[3] + c) & MASK32; st[4] = (st[4] + d) & MASK32
  st[5] = (st[5] + e) & MASK32; st[6] = (st[6] + f) & MASK32; st[7] = (st[7] + g) & MASK32; st[8] = (st[8] + h) & MASK32
end

local function sha256_bytes(msg)
  local len = #msg
  local st = {}
  for i = 1, 8 do st[i] = H256[i] end
  local bitlen = len * 8
  local padded = msg .. "\128" .. string.rep("\0", (56 - (len + 1) % 64) % 64)
  local hi = math.floor(bitlen / 4294967296) % 4294967296
  local lo = bitlen % 4294967296
  local lenbytes = string.char(math.floor(hi / 16777216) % 256, math.floor(hi / 65536) % 256, math.floor(hi / 256) % 256, hi % 256,
    math.floor(lo / 16777216) % 256, math.floor(lo / 65536) % 256, math.floor(lo / 256) % 256, lo % 256)
  padded = padded .. lenbytes
  for off = 0, #padded - 64, 64 do
    sha256_block(st, padded, off)
  end
  local out = {}
  for i = 1, 8 do out[i] = string.char(math.floor(st[i] / 16777216) % 256, math.floor(st[i] / 65536) % 256, math.floor(st[i] / 256) % 256, st[i] % 256) end
  return table.concat(out)
end

local function hex2bin(s)
  local out = {}
  for i = 1, #s, 2 do out[#out + 1] = string.char(tonumber(s:sub(i, i + 1), 16)) end
  return table.concat(out)
end

helpers.def("crypto", "sha256", "SHA-256 hex digest (RFC 6234 vectors).", {
  { name = "msg", type = "string", required = true },
}, function(a)
  return (sha256_bytes(tostring(a.msg)):gsub(".", function(ch) return string.format("%02x", ch:byte()) end)), nil
end)

-- ------------------------------------------------------------------ hmac/hkdf/pbkdf2
local function hmac_bytes(key, msg)
  local block = 64
  if #key > block then key = sha256_bytes(key) end
  key = key .. string.rep("\0", block - #key)
  local ipad, opad = {}, {}
  for i = 1, block do
    local b = key:byte(i)
    ipad[i] = string.char(b ~ 0x36)
    opad[i] = string.char(b ~ 0x5c)
  end
  return sha256_bytes(table.concat(opad) .. sha256_bytes(table.concat(ipad) .. msg))
end

helpers.def("crypto", "hmac", "HMAC-SHA256 hex digest (RFC 4231 vectors).", {
  { name = "key", type = "string", required = true },
  { name = "msg", type = "string", required = true },
}, function(a)
  return (hmac_bytes(tostring(a.key), tostring(a.msg)):gsub(".", function(ch) return string.format("%02x", ch:byte()) end)), nil
end)

helpers.def("crypto", "hkdf", "HKDF-SHA256 (RFC 5869): extract+expand with empty info; len in bytes (<= 64).", {
  { name = "salt", type = "string", required = true },
  { name = "ikm", type = "string", required = true },
  { name = "len", type = "number", required = true, desc = "output length in bytes (1..64)" },
}, function(a)
  local salt = tostring(a.salt); local ikm = tostring(a.ikm)
  local len = math.floor(a.len or 32)
  if len < 1 or len > 64 then return nil, "crypto.hkdf: len out of range (1..64)" end
  local prk = hmac_bytes(salt, ikm)
  local t, out = "", ""
  local i = 1
  while #out < len do
    t = hmac_bytes(prk, t .. string.char(i))
    out = out .. t
    i = i + 1
  end
  return (out:sub(1, len):gsub(".", function(ch) return string.format("%02x", ch:byte()) end)), nil
end)

helpers.def("crypto", "pbkdf2", "PBKDF2-HMAC-SHA256 (RFC 8018): len bytes, iterated XOR blocks.", {
  { name = "pw", type = "string", required = true },
  { name = "salt", type = "string", required = true },
  { name = "iters", type = "number", required = true, desc = "iteration count (> 0)" },
  { name = "len", type = "number", required = true, desc = "output length in bytes (1..64)" },
}, function(a)
  local pw = tostring(a.pw); local salt = tostring(a.salt)
  local iters = math.floor(a.iters or 1000)
  local len = math.floor(a.len or 16)
  if iters < 1 then return nil, "crypto.pbkdf2: iters must be >= 1" end
  if len < 1 or len > 64 then return nil, "crypto.pbkdf2: len out of range (1..64)" end
  local out = ""
  local block = 1
  while #out < len do
    local u = hmac_bytes(pw, salt .. string.char(math.floor(block / 16777216) % 256, math.floor(block / 65536) % 256, math.floor(block / 256) % 256, block % 256))
    local acc = u
    for i = 2, iters do
      u = hmac_bytes(pw, u)
      local x = {}
      for j = 1, 32 do
        x[j] = string.char(acc:byte(j) ~ u:byte(j))
      end
      acc = table.concat(x)
    end
    out = out .. acc
    block = block + 1
  end
  return (out:sub(1, len):gsub(".", function(ch) return string.format("%02x", ch:byte()) end)), nil
end)

helpers.def("crypto", "scrub", "Replace every occurrence of any secret with [REDACTED]. Never returns secrets.", {
  { name = "text", type = "string", required = true },
  { name = "secrets", type = "table", required = true, desc = "list of secret strings" },
}, function(a)
  local s = tostring(a.text)
  for _, sec in ipairs(a.secrets or {}) do
    local secret = tostring(sec)
    if secret ~= "" then
      s = s:gsub(secret, "[REDACTED]")
    end
  end
  return s
end)

-- sha512 (64-bit words as hi/lo pairs)
local K512_HEX = { "428a2f98d728ae22","7137449123ef65cd","b5c0fbcfec4d3b2f","e9b5dba58189dbbc","3956c25bf348b538",
  "59f111f1b605d019","923f82a4af194f9b","ab1c5ed5da6d8118","d807aa98a3030242","12835b0145706fbe",
  "243185be4ee4b28c","550c7dc3d5ffb4e2","72be5d74f27b896f","80deb1fe3b1696b1","9bdc06a725c71235",
  "c19bf174cf692694","e49b69c19ef14ad2","efbe4786384f25e3","0fc19dc68b8cd5b5","240ca1cc77ac9c65",
  "2de92c6f592b0275","4a7484aa6ea6e483","5cb0a9dcbd41fbd4","76f988da831153b5","983e5152ee66dfab",
  "a831c66d2db43210","b00327c898fb213f","bf597fc7beef0ee4","c6e00bf33da88fc2","d5a79147930aa725",
  "06ca6351e003826f","142929670a0e6e70","27b70a8546d22ffc","2e1b21385c26c926","4d2c6dfc5ac42aed",
  "53380d139d95b3df","650a73548baf63de","766a0abb3c77b2a8","81c2c92e47edaee6","92722c851482353b",
  "a2bfe8a14cf10364","a81a664bbc423001","c24b8b70d0f89791","c76c51a30654be30","d192e819d6ef5218",
  "d69906245565a910","f40e35855771202a","106aa07032bbd1b8","19a4c116b8d2d0c8","1e376c085141ab53",
  "2748774cdf8eeb99","34b0bcb5e19b48a8","391c0cb3c5c95a63","4ed8aa4ae3418acb","5b9cca4f7763e373",
  "682e6ff3d6b2b8a3","748f82ee5defb2fc","78a5636f43172f60","84c87814a1f0ab72","8cc702081a6439ec",
  "90befffa23631e28","a4506cebde82bde9","bef9a3f7b2c67915","c67178f2e372532b","ca273eceea26619c",
  "d186b8c721c0c207","eada7dd6cde0eb1e","f57d4f7fee6ed178","06f067aa72176fba","0a637dc5a2c898a6",
  "113f9804bef90dae","1b710b35131c471b","28db77f523047d84","32caab7b40c72493","3c9ebe0a15c9bebc",
  "431d67c49c100d4c","4cc5d4becb3e42b6","597f299cfc657e2a","5fcb6fab3ad6faec","6c44198c4a475817" }
local function hex_to_pair(h)
  return tonumber(h:sub(1, 8), 16), tonumber(h:sub(9, 16), 16)
end

helpers.def("crypto", "sha512", "SHA-512 hex digest (RFC 6234 vectors).", {
  { name = "msg", type = "string", required = true },
}, function(a)
  local msg = tostring(a.msg)
  local len = #msg
  local bitlen = len * 8
  local padded = msg .. "\128" .. string.rep("\0", (112 - (len + 1) % 128) % 128)
  local lenbytes = {}
  for i = 1, 8 do lenbytes[i] = string.char(0) end -- high 64 bits of the 128-bit length
  local ml = bitlen
  for i = 16, 9, -1 do
    lenbytes[i] = string.char(ml % 256)
    ml = math.floor(ml / 256)
  end
  padded = padded .. table.concat(lenbytes)
  local H = {}
  local H_HEX = { "6a09e667f3bcc908","bb67ae8584caa73b","3c6ef372fe94f82b","a54ff53a5f1d36f1",
    "510e527fade682d1","9b05688c2b3e6c1f","1f83d9abfb41bd6b","5be0cd19137e2179" }
  for i, hh in ipairs(H_HEX) do
    local hi, lo = hex_to_pair(hh)
    H[i] = { hi, lo }
  end
  local function add64(x, y)
    local lo = x[2] + y[2]
    local carry = math.floor(lo / (MASK32 + 1))
    return { (x[1] + y[1] + carry) & MASK32, lo & MASK32 }
  end
  local function rot64(x, n)
    local hi, lo = x[1], x[2]
    if n < 32 then
      return { ((hi >> n) | (lo << (32 - n))) & MASK32, ((lo >> n) | (hi << (32 - n))) & MASK32 }
    else
      -- rotate right by 32+m: the new high word receives the LOW m bits
      -- contribution from hi (they wrap around into lo) and lo's shifted
      -- bits; high/low words trade sources versus the n < 32 branch.
      local m = n - 32
      local mask = (1 << m) - 1
      return { ((lo >> m) | ((hi & mask) << (32 - m))) & MASK32, ((hi >> m) | ((lo & mask) << (32 - m))) & MASK32 }
    end
  end
  local function shr64(x, n)
    local hi, lo = x[1], x[2]
    if n >= 64 then return { 0, 0 } end
    if n < 32 then
      local mask = (1 << n) - 1
      -- bits entering the top of hi come from the LOW n bits of lo; bits
      -- entering lo come from the LOW n bits of hi (logical 64-bit shift).
      return { ((hi >> n) | ((lo & mask) << (32 - n))) & MASK32, ((lo >> n) | ((hi & mask) << (32 - n))) & MASK32 }
    else
      local m = n - 32
      return { lo >> m, 0 }
    end
  end
  local function bxor64(x, y) return { (x[1] ~ y[1]) & MASK32, (x[2] ~ y[2]) & MASK32 } end
  local function band64(x, y) return { (x[1] & y[1]), (x[2] & y[2]) } end
  local function bnot64(x) return { (MASK32 ~ x[1]), (MASK32 ~ x[2]) } end
  local K512 = {}
  for i, hh in ipairs(K512_HEX) do
    local hi, lo = hex_to_pair(hh)
    K512[i] = { hi, lo }
  end
  for off = 1, #padded, 128 do
    local chunk = padded:sub(off, off + 127)
    local w = {}
    for i = 1, 16 do
      local p = (i - 1) * 8
      local hi = 0; local lo = 0
      for j = 0, 3 do hi = hi * 256 + chunk:byte(p + 1 + j) end
      for j = 0, 3 do lo = lo * 256 + chunk:byte(p + 5 + j) end
      w[i] = { hi, lo }
    end
    for i = 17, 80 do
      local x = w[i - 15]; local y = w[i - 2]
      local s0 = bxor64(bxor64(rot64(x, 1), rot64(x, 8)), shr64(x, 7))
      local s1 = bxor64(bxor64(rot64(y, 19), rot64(y, 61)), shr64(y, 6))
      local w0 = add64(w[i - 16], s0)
      local w1 = add64(w[i - 7], s1)
      w[i] = add64(w0, w1)
    end
    local a, b, c, d, e, f, g, h = H[1], H[2], H[3], H[4], H[5], H[6], H[7], H[8]
    for i = 1, 80 do
      local S1 = bxor64(bxor64(rot64(e, 14), rot64(e, 18)), rot64(e, 41))
      local ch = bxor64(band64(e, f), band64(bnot64(e), g))
      local t1 = add64(add64(add64(add64(h, S1), ch), K512[i]), w[i])
      local S0 = bxor64(bxor64(rot64(a, 28), rot64(a, 34)), rot64(a, 39))
      local maj = bxor64(bxor64(band64(a, b), band64(a, c)), band64(b, c))
      local t2 = add64(S0, maj)
      h, g, f, e, d, c, b, a = g, f, e, add64(d, t1), c, b, a, add64(t1, t2)
    end
    H[1] = add64(H[1], a); H[2] = add64(H[2], b); H[3] = add64(H[3], c); H[4] = add64(H[4], d)
    H[5] = add64(H[5], e); H[6] = add64(H[6], f); H[7] = add64(H[7], g); H[8] = add64(H[8], h)
  end
  local out = {}
  for i = 1, 8 do
    out[#out + 1] = string.format("%08x", H[i][1]) .. string.format("%08x", H[i][2])
  end
  return table.concat(out)
end)

-- Canonical cross-REPL alias (src/repl/helper-catalog.ts): JS exposes
-- `crypto.random_uuid`; Lua's native v4 generator lives in the `random` pack
-- as `random.uuid4`. Reimplemented here from the entropy core so the canonical
-- name resolves regardless of the pack load order, without duplicating state.
helpers.def("crypto", "random_uuid", "RFC 4122 version 4 UUID from the OS entropy source.", {}, function()
  local bytes = _G.crypto.random_bytes(16)
  if not bytes then return nil, "crypto.random_uuid: entropy source unavailable" end
  local b = { bytes:byte(1, 16) }
  b[7] = (b[7] % 16) + 0x40
  b[9] = (b[9] % 64) + 0x80
  local hex = string.format("%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
    b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15], b[16])
  return hex, nil
end)

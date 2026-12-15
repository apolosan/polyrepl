-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- sh
helpers.def("sh", "run", "Run a shell command; returns (stdout, exit_code); stderr merged into stdout.", {
  { name = "cmd", type = "string", required = true, desc = "shell command line" },
}, function(a)
  local marker = "__LUAREPL_EXIT__"
  local h = io.popen("( " .. a.cmd .. " ) 2>&1; printf \"\n" .. marker .. "%d\" $?", "r")
  if not h then return nil, "io.popen failed" end
  local out = h:read("a")
  h:close()
  local code = 0
  local cleaned = out:gsub("\n" .. marker .. "(%d+)$", function(c) code = tonumber(c) return "" end)
  if cleaned == out then
    cleaned = out:gsub(marker .. "(%d+)$", function(c) code = tonumber(c) return "" end)
  end
  return cleaned, code
end)

helpers.def("sh", "has", "Capability detection: true when the executable exists on PATH.", {
  { name = "bin", type = "string", required = true, desc = "executable name" },
}, function(a)
  local _, code = _G.sh.run("command -v " .. U.shell_quote(a.bin) .. " >/dev/null 2>&1")
  return code == 0, nil
end)

helpers.def("sh", "getenv", "Read an environment variable (nil when unset).", {
  { name = "name", type = "string", required = true },
}, function(a)
  return os.getenv(a.name), nil
end)


-- RF-62: retry / run_batch / rate_limit (token bucket)
helpers.def("sh", "retry", "Call fn() up to attempts times until it returns (value, nil); backoff 50ms * (attempt-1).", {
  { name = "fn", type = "function", required = true },
  { name = "opts", type = "table", desc = "{ attempts=n, delay_ms=n }" },
}, function(a)
  local attempts = math.max(1, math.floor((a.opts or {}).attempts or 3))
  local delay = math.max(0, math.floor((a.opts or {}).delay_ms or 50))
  local last_err
  for i = 1, attempts do
    local ok, v, e = pcall(a.fn)
    if ok and e == nil then return v, nil end
    last_err = ok and e or v
    if i < attempts and delay > 0 then _G.time.sleep_ms(delay * (i - 1)) end
  end
  return nil, tostring(last_err)
end)

helpers.def("sh", "run_batch", "Run fn(item) for each item; returns {ok = values, errors = {index, item, err}}.", {
  { name = "items", type = "table", required = true },
  { name = "fn", type = "function", required = true },
}, function(a)
  local ok, errors = {}, {}
  for i, item in ipairs(a.items or {}) do
    local rv, re = a.fn(item)
    if re == nil then ok[i] = rv else errors[#errors + 1] = { index = i, item = item, err = re } end
  end
  return { ok = ok, errors = errors }
end)

helpers.def("sh", "rate_limit", "Token bucket: burst tokens refilled 1/s; returns nil+err when exhausted.", {
  { name = "burst", type = "number", required = true, desc = "capacity" },
  { name = "cost", type = "number", desc = "tokens per call (default 1)" },
}, function(a)
  local burst = math.floor(a.burst or 1)
  local cost = math.floor(a.cost or 1)
  if burst < 1 then return nil, "sh.rate_limit: burst must be >= 1" end
  local st = _G.__LUAREPL_RATE or { tokens = burst, ts = os.time() }
  local now = os.time()
  st.tokens = math.min(burst, st.tokens + (now - st.ts))
  st.ts = now
  if st.tokens < cost then
    _G.__LUAREPL_RATE = st
    return nil, "sh.rate_limit: exhausted"
  end
  st.tokens = st.tokens - cost
  _G.__LUAREPL_RATE = st
  return true
end)

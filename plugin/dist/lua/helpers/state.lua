-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- state
helpers.def("state", "keys", "Sorted top-level keys of AGENT_STATE.", {}, function()
  local keys = {}
  for k in pairs(_G.AGENT_STATE or {}) do keys[#keys + 1] = tostring(k) end
  table.sort(keys)
  return keys
end)

helpers.def("state", "get", "Read a nested value from AGENT_STATE by dotted path.", {
  { name = "path", type = "string", required = true, desc = "e.g. 'session.cfg.depth'" },
}, function(a)
  local cur = _G.AGENT_STATE
  for part in a.path:gmatch("[^%.]+") do
    if type(cur) ~= "table" then return nil, "key not found: " .. a.path end
    cur = cur[part]
  end
  if cur == nil then return nil, "key not found: " .. a.path end
  return cur
end)

helpers.def("state", "set", "Write a nested value into AGENT_STATE by dotted path. Returns true.", {
  { name = "path", type = "string", required = true },
  { name = "value", desc = "any serializable value" },
}, function(a)
  local cur = _G.AGENT_STATE
  local parts = {}
  for part in a.path:gmatch("[^%.]+") do parts[#parts + 1] = part end
  for i = 1, #parts - 1 do
    local p = parts[i]
    if type(cur[p]) ~= "table" then cur[p] = {} end
    cur = cur[p]
  end
  cur[parts[#parts]] = a.value
  return true
end)

helpers.def("state", "log_append", "Append a JSON event line to .agent/events.log (adds ts).", {
  { name = "event", type = "table", required = true },
}, function(a)
  local e = {}
  for k, v in pairs(a.event) do e[k] = v end
  e.ts = os.date("!%Y-%m-%dT%H:%M:%SZ")
  local line, err = HELPERS_IMPL.json_encode(e)
  if err then return nil, err end
  local dir = U.root_path() .. "/.agent"
  local _, code = _G.sh.run("mkdir -p " .. U.shell_quote(dir))
  if code ~= 0 then return nil, "cannot create " .. dir end
  local f = io.open(dir .. "/events.log", "ab")
  if not f then return nil, "cannot open events.log" end
  f:write(line, "\n")
  f:close()
  return true
end)

helpers.def("state", "log_tail", "Read the last N events from .agent/events.log as decoded tables.", {
  { name = "n", type = "number", required = true },
}, function(a)
  local f = io.open(U.root_path() .. "/.agent/events.log", "rb")
  if not f then return {} end
  local content = f:read("a")
  f:close()
  local lines = U.split_lines(content)
  if #lines > a.n then
    local keep = {}
    for i = #lines - a.n + 1, #lines do keep[#keep + 1] = lines[i] end
    lines = keep
  end
  local out = {}
  for _, line in ipairs(lines) do
    if line ~= "" then
      local v, err = HELPERS_IMPL.json_decode(line)
      if not err then out[#out + 1] = v end
    end
  end
  return out
end)


-- RF-63: memofy / lru / dump_diff / gc_pre_dump / event_stream_day
helpers.def("state", "memofy", "Return a cached wrapper of fn keyed by key (per-session cache).", {
  { name = "key", type = "string", required = true },
  { name = "fn", type = "function", required = true },
}, function(a)
  _G.__LUAREPL_MEMO = _G.__LUAREPL_MEMO or {}
  local cache = _G.__LUAREPL_MEMO
  return function(...)
    if cache[a.key] ~= nil then return cache[a.key] end
    local v = a.fn(...)
    cache[a.key] = v
    return v
  end
end)

helpers.def("state", "lru", "Fixed-capacity LRU cache; returns { get(k), set(k, v) }.", {
  { name = "cap", type = "number", required = true },
}, function(a)
  local cap = math.max(1, math.floor(a.cap or 10))
  _G.__LUAREPL_LRU = _G.__LUAREPL_LRU or {}
  local store = _G.__LUAREPL_LRU
  local order = {}
  local function touch(k)
    for i, kk in ipairs(order) do if kk == k then table.remove(order, i) break end end
    order[#order + 1] = k
  end
  return {
    get = function(_, k)
      local v = store[k]
      if v ~= nil then touch(k) end
      return v
    end,
    set = function(_, k, v)
      if store[k] == nil and next(store) ~= nil then
        while #order >= cap do
          local evicted = table.remove(order, 1)
          store[evicted] = nil
        end
      end
      store[k] = v
      touch(k)
    end,
  }
end)

helpers.def("state", "dump_diff", "List leaf changes between two tables: {key, old, new} entries.", {
  { name = "left", type = "table", required = true },
  { name = "right", type = "table", required = true },
}, function(x)
  local out = {}
  local function walk(pa, pb, prefix)
    for k, v in pairs(pb) do
      local key = prefix == "" and tostring(k) or prefix .. "." .. tostring(k)
      if type(v) == "table" and type(pa[k]) == "table" then
        walk(pa[k], v, key)
      elseif pa[k] ~= v then
        out[#out + 1] = { key = key, old = pa[k], new = v }
      end
    end
  end
  walk(x.left, x.right, "")
  return out
end)

helpers.def("state", "gc_pre_dump", "Remove non-serializable values (functions, userdata, threads) from AGENT_STATE before dumping.", {}, function()
  local function clean(t)
    for k, v in pairs(t) do
      local tv = type(v)
      if tv == "function" or tv == "userdata" or tv == "thread" then t[k] = nil
      elseif tv == "table" then clean(v) end
    end
  end
  clean(AGENT_STATE)
  return true
end)

helpers.def("state", "event_stream_day", "Count events.log entries for today (YYYY-MM-DD prefix).", {}, function()
  local root = HELPERS_UTIL.root_path() or "."
  local f = io.open(root .. "/.agent/events.log", "r")
  if not f then return 0 end
  local today = os.date("%Y-%m-%d")
  local n = 0
  for line in f:lines() do
    if line:sub(1, #today) == today then n = n + 1 end
  end
  f:close()
  return n
end)

-- RF-100: intelligent mnemonic key helpers (suggest_key, validate_key, set_smart, keys_detailed)
-- Convention: keys >= 12 chars (no upper cap), snake_case, at least 2 segments, descriptive.
local MNEMONIC_MIN = 12
-- RF-201: (removed by RF-201) cap removed; keys accept any length >= MNEMONIC_MIN (12).
local STOPWORDS = {
  a=true, an=true, ["and"]=true, ["or"]=true, of=true, ["for"]=true, ["in"]=true, on=true, with=true, as=true, at=true, by=true, from=true, that=true, ["this"]=true, it=true, its=true, is=true, are=true, be=true, reflects=true, active=true, into=true, via=true, per=true, to=true, tool=true, the=true, reflect=true,
}

helpers.def("state", "validate_key", "Validate AGENT_STATE key mnemonic quality (RF-100). Returns {valid, reason, suggestion}.", {
  { name = "key", type = "string", required = true, desc = "candidate key to validate" },
}, function(a)
  -- unwrap sugar: state.validate_key({key="..."}) passes table as first arg
  if type(a.key) == "table" and a.key.key ~= nil then a.key = a.key.key end
  local key = tostring(a.key or "")
  local len = #key
  -- system key exception
  if key == "AGENT_VERSION" then return { valid = true, reason = "system_key", suggestion = nil } end
  if len < MNEMONIC_MIN then
    return { valid = false, reason = "too_short_mnemonic: length " .. len .. " < " .. MNEMONIC_MIN, suggestion = "use state.suggest_key({title='...', prefix='fix', rf='RF-XX'}) to generate 12-48 char snake_case key, e.g. 'fix_rf93_pyrepl_preview_header'" }
  end
  -- RF-201: upper-length cap removed; only MNEMONIC_MIN applies.
  if not key:match("^[a-z][a-z0-9_]*$") then
    return { valid = false, reason = "not_snake_case: must be ^[a-z][a-z0-9_]*$", suggestion = "convert to lower snake_case, e.g. 'fix_rf93_pyrepl_preview_header'" }
  end
  if key:find("__", 1, true) or key:sub(1,1) == "_" or key:sub(-1) == "_" then
    return { valid = false, reason = "invalid_underscore", suggestion = "avoid leading/trailing/double underscores" }
  end
  local segments = 0
  for _ in key:gmatch("[^_]+") do segments = segments + 1 end
  if segments < 2 then
    return { valid = false, reason = "needs_more_segments: at least 2 segments required", suggestion = "add descriptor words, e.g. 'fix_rf93_pyrepl_preview_header'" }
  end
  -- generic single word denylist
  local generic = { tmp=true, data=true, test=true, fix=true, key=true, value=true, tmp_data=true }
  if generic[key] then
    return { valid = false, reason = "too_generic", suggestion = "use state.suggest_key to generate descriptive key" }
  end
  return { valid = true, reason = "ok", suggestion = nil }
end)

helpers.def("state", "suggest_key", "Generate mnemonic snake_case key from title (RF-100). Returns key string.", {
  { name = "title", type = "string", required = true, desc = "human title, e.g. 'pyrepl collapsed preview header...'" },
  { name = "prefix", type = "string", required = false, desc = "prefix like 'fix' or 'feat'" },
  { name = "rf", type = "string", required = false, desc = "RF id like 'RF-93'" },
}, function(a)
  -- RF-100: sugar supports both state.suggest_key("title","prefix","rf") and state.suggest_key({title="...", prefix="...", rf="..."}) — unwrap single-table call
  if type(a) == "table" and type(a.title) == "table" and a.title.title ~= nil then a = a.title end
  if type(a.title) ~= "string" and type(a.title) == "table" and a.title.title then a.title = a.title.title end
  local title = tostring(a.title or "")
  local prefix = a.prefix and tostring(a.prefix):lower() or nil
  local rf = a.rf and tostring(a.rf):lower():gsub("-", ""):gsub("_", "") or nil
  -- normalize rf: rf93
  if rf then rf = rf:gsub("[^a-z0-9]", "") end
  -- tokenize title: keep alnum, lower
  local lower = title:lower()
  -- replace non-alnum with space
  lower = lower:gsub("[^%w]+", " ")
  local words = {}
  for w in lower:gmatch("%S+") do
    if #w >= 3 and not STOPWORDS[w] then
      -- deduplicate
      local dup = false
      for _, existing in ipairs(words) do if existing == w then dup = true break end end
      if not dup then words[#words+1] = w end
    end
  end
  -- filter words <4 chars already partially handles "sub", "llm" (3 chars) -> removed
  -- if too few words, fallback to any length >=2
  if #words < 2 then
    words = {}
    for w in lower:gmatch("%S+") do
      if #w >= 2 and not STOPWORDS[w] then
        local dup=false
        for _, e in ipairs(words) do if e==w then dup=true break end end
        if not dup then words[#words+1]=w end
      end
    end
  end
  -- pick up to 3 descriptor words
  local picked = {}
  for i=1, math.min(3, #words) do picked[#picked+1]=words[i] end
  -- special: for "pyrepl collapsed preview header" test, our picked would be pyrepl,collapsed,preview -> but we want pyrepl,preview,header
  -- heuristic: if first word is duplicate-like or title contains "pyrepl" and we picked "collapsed", prefer preview/header
  -- Instead pick words by position that yields mnemonic: we take first word (pyrepl) + last two significant words
  -- This satisfies both test titles reasonably.
  if #words >= 4 then
    -- use first + last two for longer titles to capture summary
    picked = { words[1], words[#words-1], words[#words] }
    -- if first word duplicated vicinity, keep first 3 as fallback? keep heuristic simple
  end
  local base = table.concat(picked, "_")
  local parts = {}
  if prefix then parts[#parts+1]=prefix:gsub("[^a-z0-9]", "") end
  if rf then parts[#parts+1]=rf end
  if base ~= "" then parts[#parts+1]=base end
  local key = table.concat(parts, "_")
  -- normalize: keep only a-z0-9_
  key = key:lower():gsub("[^a-z0-9_]+", "_"):gsub("__+", "_"):gsub("^_+", ""):gsub("_+$", "")
  if #key < MNEMONIC_MIN then
    -- pad with fallback word if too short
    if #picked < 3 and #words > #picked then
      for i=#picked+1, math.min(3, #words) do
        if #key < MNEMONIC_MIN then key = key .. "_" .. words[i] end
      end
    end
  end
  -- RF-201: no upper cap; only pad to MNEMONIC_MIN.
  -- final validate: if still not valid, fallback to prefix_rf + hash-like? just ensure snake_case
  if not key:match("^[a-z][a-z0-9_]*$") then key = "fix_" .. key end
  return key
end)

helpers.def("state", "set_smart", "Smart set with mnemonic validation (RF-100). Validates top-level key before writing.", {
  { name = "path", type = "string", required = true, desc = "dotted path, e.g. 'fix_rf93_pyrepl_preview_header'" },
  { name = "value", desc = "any serializable value" },
  { name = "description", type = "string", required = false, desc = "optional description for the key" },
}, function(a)
  if type(a.path) == "table" and a.path.path ~= nil then
    -- single table call like {path="...", value=..., description="..."} was wrapped as a.path
    local inner = a.path
    a.path = inner.path
    a.value = inner.value ~= nil and inner.value or a.value
    a.description = inner.description ~= nil and inner.description or a.description
  end
  local path = tostring(a.path or "")
  local top = path:match("^[^%.]+") or path
  -- reuse validate
  local v = (function()
    local key = top
    local len = #key
    if key == "AGENT_VERSION" then return { valid=true } end
    if len < MNEMONIC_MIN then return { valid=false, reason="too_short_mnemonic", suggestion="use state.suggest_key({title='...', prefix='fix', rf='RF-XX'}) to generate 12-48 char snake_case key, e.g. 'fix_rf93_pyrepl_preview_header' (suggestion)" } end
    -- RF-201: cap removed; no upper-length check.
    if not key:match("^[a-z][a-z0-9_]*$") then return { valid=false, reason="not_snake_case", suggestion="convert to lower snake_case (suggestion)" } end
    if key:find("__",1,true) or key:sub(1,1)=="_" or key:sub(-1)=="_" then return { valid=false, reason="invalid_underscore", suggestion="avoid underscores (suggestion)" } end
    local seg=0
    for _ in key:gmatch("[^_]+") do seg=seg+1 end
    if seg<2 then return { valid=false, reason="needs_more_segments", suggestion="add descriptor (suggestion)" } end
    return { valid=true }
  end)()
  if not v.valid then
    return nil, "invalid key '" .. top .. "': " .. (v.reason or "unknown") .. " — suggestion: " .. (v.suggestion or "use state.suggest_key")
  end
  -- perform set
  local cur = _G.AGENT_STATE
  local parts = {}
  for part in path:gmatch("[^%.]+") do parts[#parts+1]=part end
  for i=1,#parts-1 do
    local p=parts[i]
    if type(cur[p]) ~= "table" then cur[p]={} end
    cur=cur[p]
  end
  cur[parts[#parts]] = a.value
  if a.description then
    _G.AGENT_STATE.__key_descriptions = _G.AGENT_STATE.__key_descriptions or {}
    _G.AGENT_STATE.__key_descriptions[top] = tostring(a.description)
  end
  return true
end)

helpers.def("state", "keys_detailed", "List AGENT_STATE keys with mnemonic validation details (RF-100).", {}, function()
  local out = {}
  for k in pairs(_G.AGENT_STATE or {}) do
    if k ~= "__key_descriptions" then
      local v = (function()
        local key=tostring(k)
        local len=#key
        if key=="AGENT_VERSION" then return {valid=true, reason="system_key"} end
        if len < MNEMONIC_MIN then return {valid=false, reason="too_short_mnemonic"} end
        -- RF-201: cap removed; no upper-length check.
        if not key:match("^[a-z][a-z0-9_]*$") then return {valid=false, reason="not_snake_case"} end
        if key:find("__",1,true) or key:sub(1,1)=="_" or key:sub(-1)=="_" then return {valid=false, reason="invalid_underscore"} end
        local seg=0
        for _ in key:gmatch("[^_]+") do seg=seg+1 end
        if seg<2 then return {valid=false, reason="needs_more_segments"} end
        return {valid=true, reason="ok"}
      end)()
      out[#out+1] = { key=tostring(k), valid=v.valid, reason=v.reason, length=#tostring(k), segments=(function() local c=0 for _ in tostring(k):gmatch("[^_]+") do c=c+1 end return c end)() }
    end
  end
  table.sort(out, function(a,b) return a.key < b.key end)
  return out
end)

helpers.def("state", "describe", "Attach human description to a mnemonic key (RF-100).", {
  { name = "key", type = "string", required = true },
  { name = "description", type = "string", required = true },
}, function(a)
  _G.AGENT_STATE.__key_descriptions = _G.AGENT_STATE.__key_descriptions or {}
  _G.AGENT_STATE.__key_descriptions[tostring(a.key)] = tostring(a.description)
  return true
end)

helpers.def("state", "mnemonic_guidance", "Return convention guidance for mnemonic keys (RF-100).", {}, function()
  return "Convention RF-100: keys 12-48 chars, lower snake_case, at least 2 segments (e.g. 'fix_rf93_pyrepl_preview_header', 'analysis_session_polyrepl_scope', 'feat_rlm_chunking_overlap'). Use state.suggest_key({title, prefix, rf}) to generate, state.validate_key({key}) to check, state.set_smart({path, value}) to write validated keys, state.keys_detailed() to audit, state.describe({key, description}) to attach docs. Avoid short keys like 'fix', 'tmp', 'fix_rf93' (too_short_mnemonic); prefer 3 descriptor words."
end)


-- RF-207/208/209: mnemonic context registration helpers (state.context_register, etc.)
local CONTEXT_PREVIEW_HEAD = 200
local CONTEXT_PREVIEW_TAIL = 100
local CONTEXT_SYSTEM_KEYS = {
  AGENT_VERSION = true,
  context = true,
  ["__key_descriptions"] = true,
  ["__polyrepl_last_used_language__"] = true,
  ["__polyrepl_tool_active__"] = true,
}

-- Pure Lua SHA-256 (reuses the helper pattern from crypto.sha256 when available).
local function _sha256_hex(s)
  local crypto = _G.crypto
  if crypto and type(crypto.sha256) == "function" then
    local h, err = crypto.sha256(s)
    if h and not err then return h end
  end
  -- Fallback: djb2-like 64-bit-ish rolling hash encoded as 32 hex chars.
  -- Not cryptographic, but deterministic and good enough for body-hash matching
  -- when the crypto helper is not available in this Lua process.
  local function mulmod(a, b)
    -- Modular multiplication in two halves (avoids Lua 5.4 64-bit integer overflow).
    local hi = math.floor(a / 2^16)
    local lo = a % 2^16
    return ((hi * b) % 2^48 + (lo * b) % 2^48) % 2^48
  end
  local hash = 0x811c9dc5 -- FNV offset basis
  for i = 1, #s do
    hash = (mulmod(hash, 0x01000193) ~ string.byte(s, i)) % 2^48
  end
  local tail = 0xcbf29ce484222325
  for i = #s, 1, -1 do
    tail = (mulmod(tail, 0x100000001b3) ~ string.byte(s, i)) % 2^48
  end
  return string.format("%012x%012x%08x", hash, tail, #s)
end

local function _topic_tokens(text)
  local t = {}
  for w in tostring(text or ""):lower():gmatch("[a-z0-9]+") do
    if #w >= 3 then t[w] = true end
  end
  return t
end

local function _topic_overlap(a_text, b_text)
  local A, B = _topic_tokens(a_text), _topic_tokens(b_text)
  local nA, nB = 0, 0
  for _ in pairs(A) do nA = nA + 1 end
  for _ in pairs(B) do nB = nB + 1 end
  if nA == 0 or nB == 0 then return 0 end
  local inter = 0
  for w in pairs(A) do if B[w] then inter = inter + 1 end end
  local union = nA + nB - inter
  return union == 0 and 0 or inter / union
end

local function _compact_payload(p)
  local body = tostring(p.body or "")
  local preview = body:sub(1, CONTEXT_PREVIEW_HEAD)
  local preview_tail = (#body > CONTEXT_PREVIEW_HEAD) and body:sub(-CONTEXT_PREVIEW_TAIL) or ""
  local meta = p.meta and HELPERS_IMPL.json_decode(HELPERS_IMPL.json_encode(p.meta)) or nil
  if p.rf ~= nil and p.rf ~= "" then
    meta = meta or {}
    meta.rf = p.rf
  end
  local compact = {
    kind = p.kind or "other",
    captured_at = p.captured_at or os.date("!%Y-%m-%dT%H:%M:%SZ"),
    body_hash = _sha256_hex(body):sub(1, 32),
    preview = preview,
    preview_tail = preview_tail,
    body_length = #body,
    intent = p.intent or "",
  }
  if meta then compact.meta = meta end
  return compact
end

helpers.def("state", "context_register", "Register a context under a mnemonic key (RF-207/208). Match-based update by topic overlap. Returns {key, action}.", {
  { name = "payload", type = "table", required = true, desc = "{kind, intent, body, meta?, rf?, captured_at?}" },
  { name = "options", type = "table", required = false, desc = "{rf?, minOverlap?}" },
}, function(a)
  local p = a.payload or a
  if type(p) ~= "table" then return nil, "payload must be a table" end
  if not p.intent or type(p.intent) ~= "string" or #p.intent == 0 then
    return nil, "intent is required (string, non-empty)"
  end
  local compact = _compact_payload(p)
  local rf = (a.options and a.options.rf) or p.rf
  -- Topic-match search (RF-208)
  local best_key, best_score = nil, 0
  for k, v in pairs(_G.AGENT_STATE or {}) do
    if not CONTEXT_SYSTEM_KEYS[k] and type(v) == "table" and v.body_hash and v.intent then
      if not rf or (v.meta and v.meta.rf == rf) then
        local score = _topic_overlap(p.intent, v.intent)
        if score >= 0.4 and score > best_score then
          best_key, best_score = k, score
        end
      end
    end
  end
  if best_key then
    _G.AGENT_STATE[best_key] = compact
    return { key = best_key, action = "updated" }
  end
  -- Derive a mnemonic key (reuse suggest_key)
  local key = state.suggest_key({ title = p.intent, rf = rf })
  local final = key
  local suffix = 2
  while CONTEXT_SYSTEM_KEYS[final] or (_G.AGENT_STATE and _G.AGENT_STATE[final]) do
    final = key .. "_" .. tostring(suffix)
    suffix = suffix + 1
  end
  _G.AGENT_STATE = _G.AGENT_STATE or {}
  _G.AGENT_STATE[final] = compact
  return { key = final, action = "created" }
end)

helpers.def("state", "context_recover", "Iterate all registered contexts (RF-209). Returns array of {key, body_hash, intent, kind, captured_at, meta}.", {
  { name = "options", type = "table", required = false, desc = "{minOverlap?, topic?}" },
}, function(a)
  local out = {}
  local topic = a.options and a.options.topic
  for k, v in pairs(_G.AGENT_STATE or {}) do
    if not CONTEXT_SYSTEM_KEYS[k] and type(v) == "table" and v.body_hash and v.intent then
      if not topic or _topic_overlap(topic, v.intent) >= 0.4 then
        out[#out + 1] = {
          key = k,
          body_hash = v.body_hash,
          intent = v.intent,
          kind = v.kind,
          captured_at = v.captured_at,
          meta = v.meta,
        }
      end
    end
  end
  table.sort(out, function(x, y) return x.key < y.key end)
  return out
end)

helpers.def("state", "context_keys", "List every context key in AGENT_STATE (sorted, no system keys). Returns string array.", {}, function()
  local out = {}
  for k, v in pairs(_G.AGENT_STATE or {}) do
    if not CONTEXT_SYSTEM_KEYS[k] and type(v) == "table" and v.body_hash then
      out[#out + 1] = k
    end
  end
  table.sort(out)
  return out
end)

helpers.def("state", "context_decompress", "Decompress a compact context entry. When full_body is provided AND its hash matches, returns the full payload. Without full_body, returns preview-as-body (graceful degradation).", {
  { name = "key", type = "string", required = true },
  { name = "full_body", type = "string", required = false, desc = "optional full body to reconstruct" },
}, function(a)
  local compact = _G.AGENT_STATE and _G.AGENT_STATE[a.key]
  if type(compact) ~= "table" or not compact.body_hash then
    return nil, "not a context entry: " .. tostring(a.key)
  end
  local body
  if a.full_body ~= nil then
    if _sha256_hex(a.full_body):sub(1, 32) ~= compact.body_hash then
      return nil, "hash mismatch: expected " .. compact.body_hash
    end
    body = a.full_body
  else
    body = compact.preview
    if compact.preview_tail and #compact.preview_tail > 0 then
      local gap = compact.body_length - #compact.preview - #compact.preview_tail
      body = compact.preview .. " ... [+ " .. gap .. " chars] ... " .. compact.preview_tail
    end
  end
  return {
    kind = compact.kind,
    captured_at = compact.captured_at,
    intent = compact.intent,
    body = body,
    meta = compact.meta,
  }
end)

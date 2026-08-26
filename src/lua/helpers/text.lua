-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- text
helpers.def("text", "lines", "Split a string into lines.", {
  { name = "text", type = "string", required = true },
}, function(a) return U.split_lines(a.text) end)

helpers.def("text", "peek", "First N lines + total count (print-gating friendly).", {
  { name = "text", type = "string", required = true },
  { name = "n", type = "number", required = true },
}, function(a)
  local lines = U.split_lines(a.text)
  local n = math.min(math.floor(a.n), #lines)
  local shown = table.concat(lines, "\n", 1, n)
  if #lines > n then shown = shown .. "\n... (" .. #lines .. " lines total)" end
  return shown
end)

helpers.def("text", "grep", "Lines matching a Lua pattern with symmetric context (grep -C style).", {
  { name = "text", type = "string", required = true },
  { name = "pattern", type = "string", required = true },
  { name = "context", type = "number", desc = "lines of context around each match (default 0)" },
}, function(a)
  local lines = U.split_lines(a.text)
  local ctx = math.floor(a.context or 0)
  local shown = {}
  local last = 0
  for i, line in ipairs(lines) do
    if line:find(a.pattern) then
      local from = math.max(1, i - ctx)
      local to = math.min(#lines, i + ctx)
      for j = from, to do
        if j > last then shown[#shown + 1] = lines[j] end
      end
      last = to
    end
  end
  return table.concat(shown, "\n")
end)

helpers.def("text", "truncate", "Truncate text to max bytes with an annotation.", {
  { name = "text", type = "string", required = true },
  { name = "max", type = "number", required = true },
}, function(a)
  local max = math.floor(a.max)
  if #a.text <= max then return a.text end
  return a.text:sub(1, max) .. "\n...[truncated " .. max .. "/" .. #a.text .. " bytes]"
end)

helpers.def("text", "url_encode", "Percent-encode a string for URLs.", {
  { name = "text", type = "string", required = true },
}, function(a)
  return (a.text:gsub("([^A-Za-z0-9%-_%.~])", function(c)
    return string.format("%%%02X", c:byte())
  end)), nil
end)

helpers.def("text", "url_decode", "Percent-decode a URL string.", {
  { name = "text", type = "string", required = true },
}, function(a)
  return (a.text:gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end)), nil
end)


-- shared base64 tables (pure Lua stdlib, 5.1-5.5)
local B64_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local B64_REV = {}
for _i = 1, #B64_ALPHA do B64_REV[B64_ALPHA:sub(_i, _i)] = _i - 1 end

helpers.def("text", "base64_encode", "Base64-encode a string (standard alphabet, padded).", {
  { name = "text", type = "string", required = true },
}, function(a)
  local s = a.text
  local out = {}
  for i = 1, #s, 3 do
    local b1 = s:byte(i)
    local b2 = s:byte(i + 1)
    local b3 = s:byte(i + 2)
    local n = b1 * 65536 + (b2 or 0) * 256 + (b3 or 0)
    out[#out + 1] = B64_ALPHA:sub(math.floor(n / 262144) + 1, math.floor(n / 262144) + 1)
    out[#out + 1] = B64_ALPHA:sub(math.floor(n / 4096) % 64 + 1, math.floor(n / 4096) % 64 + 1)
    out[#out + 1] = b2 and B64_ALPHA:sub(math.floor(n / 64) % 64 + 1, math.floor(n / 64) % 64 + 1) or "="
    out[#out + 1] = b3 and B64_ALPHA:sub(n % 64 + 1, n % 64 + 1) or "="
  end
  return table.concat(out), nil
end)

helpers.def("text", "base64_decode", "Base64-decode standard or URL-safe alphabet; tolerates missing padding. Returns (string, err).", {
  { name = "text", type = "string", required = true },
}, function(a)
  local s = a.text:gsub("%s+", ""):gsub("-", "+"):gsub("_", "/")
  local rem = #s % 4
  if rem == 1 then return nil, "invalid base64 length" end
  if rem > 0 then s = s .. string.rep("=", 4 - rem) end
  local out = {}
  local i = 1
  while i <= #s do
    local c1 = B64_REV[s:sub(i, i)]
    local c2 = B64_REV[s:sub(i + 1, i + 1)]
    if not c1 or not c2 then return nil, "invalid base64 character at offset " .. i end
    local c3 = B64_REV[s:sub(i + 2, i + 2)]
    local c4 = B64_REV[s:sub(i + 3, i + 3)]
    local n = c1 * 262144 + c2 * 4096 + (c3 or 0) * 64 + (c4 or 0)
    out[#out + 1] = string.char(math.floor(n / 65536))
    if c3 then out[#out + 1] = string.char(math.floor(n / 256) % 256) end
    if c3 and c4 then out[#out + 1] = string.char(n % 256) end
    i = i + 4
  end
  return table.concat(out), nil
end)

-- RF-61: csv/ini/levenshtein/word_wrap/ansi_strip/md_table/slugify/glob_to_lua
helpers.def("text", "csv_parse", "Parse RFC 4180 CSV into a list of field lists.", {
  { name = "s", type = "string", required = true },
}, function(a)
  local s = tostring(a.s)
  local rows, row, field, inq = {}, {}, "", false
  local i = 1
  while i <= #s do
    local ch = s:sub(i, i)
    if inq then
      if ch == '"' then
        if s:sub(i + 1, i + 1) == '"' then field = field .. '"'; i = i + 1
        else inq = false end
      else field = field .. ch end
    else
      if ch == '"' then inq = true
      elseif ch == "," then row[#row + 1] = field; field = ""
      elseif ch == "\n" or ch == "\r" then
        row[#row + 1] = field
        rows[#rows + 1] = row
        row, field = {}, ""
        if s:sub(i + 1, i + 1) == "\n" then i = i + 1 end
      else field = field .. ch end
    end
    i = i + 1
  end
  if field ~= "" or #row > 0 then row[#row + 1] = field; rows[#rows + 1] = row end
  return rows
end)

helpers.def("text", "csv_encode", "Encode rows as RFC 4180 CSV (quotes fields containing comma, quote or newline).", {
  { name = "rows", type = "table", required = true },
}, function(a)
  local out = {}
  local function cell(v)
    local s = tostring(v)
    if s:find('[,' .. '"' .. '\n]') then return '"' .. s:gsub('"', '""') .. '"' end
    return s
  end
  for _, row in ipairs(a.rows or {}) do
    local cols = {}
    for _, c in ipairs(row) do cols[#cols + 1] = cell(c) end
    out[#out + 1] = table.concat(cols, ",")
  end
  return table.concat(out, "\n") .. (out[1] and "\n" or "")
end)

helpers.def("text", "ini_parse", "Parse INI text into { section = { key = value } }.", {
  { name = "s", type = "string", required = true },
}, function(a)
  local ini = {}
  local sec = ini
  for line in (tostring(a.s) .. "\n"):gmatch("(.-)\n") do
    local ls = line:gsub("^%s+", ""):gsub("%s+$", "")
    if ls ~= "" and ls:sub(1, 1) ~= ";" and ls:sub(1, 1) ~= "#" then
      local sn = ls:match("^%[(.+)%]$")
      if sn then sec = {}; ini[sn] = sec
      else
        local k, v = ls:match("^([^=]+)=(.*)$")
        if k then sec[(k:gsub("^%s+", ""):gsub("%s+$", ""))] = (v:gsub("^%s+", ""):gsub("%s+$", "")) end
      end
    end
  end
  return ini
end)

helpers.def("text", "levenshtein", "Levenshtein edit distance between two strings.", {
  { name = "a", type = "string", required = true },
  { name = "b", type = "string", required = true },
}, function(x)
  local a, b = tostring(x.a), tostring(x.b)
  if #a == 0 then return #b end
  if #b == 0 then return #a end
  local prev = {}
  for j = 0, #b do prev[j + 1] = j end
  for i = 1, #a do
    local cur = { i }
    for j = 1, #b do
      local cost = a:byte(i) == b:byte(j) and 0 or 1
      cur[j + 1] = math.min(prev[j + 1] + 1, cur[j] + 1, prev[j] + cost)
    end
    prev = cur
  end
  return prev[#b + 1]
end)

helpers.def("text", "word_wrap", "Greedy word wrap to cols (returns list of lines).", {
  { name = "s", type = "string", required = true },
  { name = "cols", type = "number", required = true },
}, function(x)
  local cols = math.max(1, math.floor(x.cols or 80))
  local out = {}
  local line = ""
  for word in (tostring(x.s) .. " "):gmatch("(%S+)%s+") do
    if line == "" then line = word
    elseif #line + 1 + #word <= cols then line = line .. " " .. word
    else out[#out + 1] = line; line = word end
  end
  if line ~= "" then out[#out + 1] = line end
  return out
end)

helpers.def("text", "ansi_strip", "Remove ANSI escape sequences (CSI).", {
  { name = "s", type = "string", required = true },
}, function(x)
  return (tostring(x.s):gsub("\27%[[0-9;]*m", ""))
end)

helpers.def("text", "md_table", "Build a GitHub-flavored markdown table from rows (first row = header).", {
  { name = "rows", type = "table", required = true },
}, function(x)
  local rows = x.rows or {}
  if #rows == 0 then return "" end
  local out = {}
  local function esc(v) return tostring(v):gsub("|", "\\|") end
  local header = {}
  for _, c in ipairs(rows[1]) do header[#header + 1] = esc(c) end
  out[#out + 1] = "| " .. table.concat(header, " | ") .. " |"
  local sep = {}
  for _ = 1, #header do sep[#sep + 1] = "---" end
  out[#out + 1] = "| " .. table.concat(sep, " | ") .. " |"
  for i = 2, #rows do
    local cells = {}
    for _, c in ipairs(rows[i]) do cells[#cells + 1] = esc(c) end
    out[#out + 1] = "| " .. table.concat(cells, " | ") .. " |"
  end
  return table.concat(out, "\n")
end)

helpers.def("text", "slugify", "Lowercase, non-alphanumeric chars become single hyphens.", {
  { name = "s", type = "string", required = true },
}, function(x)
  local s = tostring(x.s):lower()
  s = s:gsub("[^%w]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
  return s
end)

helpers.def("text", "glob_to_lua", "Convert a glob (* and ?) to a Lua pattern anchored at both ends.", {
  { name = "glob", type = "string", required = true },
}, function(x)
  local p = tostring(x.glob):gsub("[%^%$%(%)%%%.%[%]%+%-]", "%%%1"):gsub("%*", ".*"):gsub("%?", ".")
  return "^" .. p .. "$"
end)

-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- web
local function utf8_char(cp)
  if cp < 128 then return string.char(cp) end
  if cp < 2048 then return string.char(192 + math.floor(cp / 64), 128 + cp % 64) end
  if cp < 65536 then return string.char(224 + math.floor(cp / 4096), 128 + math.floor(cp / 64) % 64, 128 + cp % 64) end
  return string.char(240 + math.floor(cp / 262144), 128 + math.floor(cp / 4096) % 64, 128 + math.floor(cp / 64) % 64, 128 + cp % 64)
end

local function html_unescape(s)
  s = s:gsub("&#(%d+);", function(n) return utf8_char(tonumber(n)) end)
  s = s:gsub("&#x(%x+);", function(h) return utf8_char(tonumber(h, 16)) end)
  s = s:gsub("&nbsp;", " "):gsub("&amp;", "&"):gsub("&quot;", '"'):gsub("&#39;", "'"):gsub("&lt;", "<"):gsub("&gt;", ">")
  return s
end

helpers.def("web", "fetch", "HTTP GET/POST via curl: returns (body, err). Non-2xx -> err containing the status.", {
  { name = "url", type = "string", required = true },
  { name = "method", type = "string", desc = "GET (default) or POST/..." },
  { name = "headers", type = "table", desc = "extra headers { name = value }" },
  { name = "body", type = "string", desc = "request body for POST" },
  { name = "timeout", type = "number", desc = "seconds (default 30)" },
}, function(a)
  local has, _ = _G.sh.has("curl")
  if not has then return nil, "web.fetch requires external 'curl' (see docs/HELPERS_TO_MODIFY.md)" end
  -- RF-51: default User-Agent — many APIs/CDNs reject curl's bare UA (Bing bot
  -- blocks, GitHub edge cases). Caller headers win when provided.
  local headers = {}
  if a.headers then for k, v in pairs(a.headers) do headers[k] = v end end
  local ua_user = false
  for k in pairs(headers) do if k:lower() == "user-agent" then ua_user = true end end
  if not ua_user then headers["User-Agent"] = "luarepl/0.4.0 (curl)" end
  local args = { "-sSL", "-m", tostring(a.timeout or 30), "-w", U.shell_quote("\\n__HTTPSTATUS__%{http_code}") }
  if a.method and a.method ~= "GET" then
    args[#args + 1] = "-X"; args[#args + 1] = U.shell_quote(a.method)
  end
  for k, v in pairs(headers) do
    args[#args + 1] = "-H"; args[#args + 1] = U.shell_quote(k .. ": " .. tostring(v))
  end
  if a.body then
    args[#args + 1] = "-d"; args[#args + 1] = U.shell_quote(a.body)
  end
  local cmd = "curl " .. table.concat(args, " ") .. " " .. U.shell_quote(a.url)
  local out = _G.sh.run(cmd)
  local status_s = out:match("\n__HTTPSTATUS__(%d+)%s*$")
  local body = status_s and out:gsub("\n__HTTPSTATUS__(%d+)%s*$", "") or out
  if not status_s then
    status_s = out:match("__HTTPSTATUS__(%d+)%s*$")
    body = status_s and out:gsub("__HTTPSTATUS__(%d+)%s*$", "") or out
  end
  local status = tonumber(status_s)
  if not status then return nil, "curl produced no status line: " .. (out or ""):sub(1, 200) end
  if status >= 400 then
    -- RF-51: useful errors — status plus a body snippet (API JSON messages etc.).
    local clean = (body or ""):gsub("%s+", " "):gsub("^%s+", ""):sub(1, 180)
    if clean ~= "" then return nil, ("HTTP %d: %s"):format(status, clean) end
    return nil, "HTTP " .. status
  end
  return body, nil
end)

helpers.def("web", "_parse_ddg", "Parse DuckDuckGo lite/html results into {title,url,snippet}[].", {
  { name = "html", type = "string", required = true },
}, function(a)
  local results = {}
  for href, title in a.html:gmatch('<a[^>]*href="([^"]*)"[^>]*>(.-)</a>') do
    local u = href:match("uddg=([^&]+)")
    if u then
      u = html_unescape(u)
      u = (u:gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end))
      title = html_unescape(title)
      title = title:gsub("<[^>]*>", ""):gsub("^%s+", ""):gsub("%s+$", "")
      results[#results + 1] = { title = title, url = u, snippet = "" }
    end
  end
  return results
end)

helpers.def("web", "_parse_bing", "Parse Bing SERP HTML into {title,url,snippet}[]. Decodes and validates ck/a u= base64 payloads.", {
  { name = "html", type = "string", required = true },
}, function(a)
  local results = {}
  local html = a.html
  local start = html:find('<li class="b_algo"', 1, true)
  while start do
    local nxt = html:find('<li class="b_algo"', start + 1, true)
    local block = html:sub(start, nxt and (nxt - 1) or #html)
    local href, title = block:match('<h2[^>]*>%s*<a[^>]*href="([^"]*)"[^>]*>(.-)</a>')
    if href and title then
      href = html_unescape(href)
      title = html_unescape(title):gsub("<[^>]*>", " "):gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
      local url
      local uparam = href:match("[?&]u=([^&]+)")
      if uparam then
        local dec, derr = _G.text.base64_decode(uparam)
        if not derr and dec and dec:match("^https?://") then url = dec end
      end
      if not url and href:match("^https?://") then url = href end
      if url and url ~= "" and title ~= "" then
        local cap = block:match('class="b_caption"[^>]*>(.-)</div>')
        if not cap then cap = block:match('<p[^>]*>(.-)</p>') end
        local snip = ""
        if cap then
          snip = html_unescape(cap):gsub("<[^>]*>", " "):gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
        end
        results[#results + 1] = { title = title, url = url, snippet = snip }
      end
    end
    start = nxt
  end
  return results
end)

helpers.def("web", "search", "Search the web: returns {title,url,snippet}[]. Uses the jina reader proxy over DuckDuckGo html (direct Bing/DDG SERPs serve bot-block pages from this host). Requires curl.", {
  { name = "query", type = "string", required = true },
  { name = "n", type = "number", desc = "max results (default 10)" },
}, function(a)
  local encoded = (a.query:gsub("([^A-Za-z0-9%-_%.~])", function(ch)
    return string.format("%%%02X", ch:byte())
  end))
  -- RF-52: jina fetches server-side (their IPs), so the SERP is real even from
  -- datacenter hosts; output is markdown, parsed in pure Lua.
  -- RF-WEBSEARCH-01: an OPTIONAL JINA_API_KEY authenticates the request (jina rate-limits per key instead of
  -- per IP once one is sent; keyless access keeps working, rate-limited per IP).
  -- RF-WEBSEARCH-03: `lite` first — through jina the `html` endpoint now answers DuckDuckGo's bot
  -- challenge (a captcha page with zero results), while `lite` still returns real SERPs.
  local opts = { timeout = 40 }
  local jina_key = (os.getenv("JINA_API_KEY") or ""):match("^%s*(.-)%s*$")
  if jina_key ~= "" then opts.headers = { Authorization = "Bearer " .. jina_key } end
  local results = {}
  local seen = {}
  local first_err = nil
  for _, endpoint in ipairs({ "https://lite.duckduckgo.com/lite/?q=", "https://html.duckduckgo.com/html/?q=" }) do
    if #results == 0 then
      local html, err = _G.web.fetch("https://r.jina.ai/" .. endpoint .. encoded, opts)
      if err then
        first_err = first_err or err
      else
        local last = nil
        for tt, u in html:gmatch("%[([^%]]+)%]%(([^%)]+)%)") do
          if not tt:find("![Image", 1, true) and u:find("uddg=", 1, true) then
            local real = u:match("uddg=([^&]+)")
            if real then
              real = real:gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end)
              if real:match("^https?://") then
                local title = tt:gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
                if not seen[real] and title ~= "" then
                  if #title > 40 and last and last.snippet == "" then
                    last.snippet = title -- long link text = the result snippet
                  else
                    seen[real] = true
                    last = { title = title, url = real, snippet = "" }
                    results[#results + 1] = last
                  end
                end
              end
            end
          end
        end
      end
    end
  end
  if #results == 0 and first_err then
    -- RF-WEBSEARCH-02: a 403/429 means the keyless upstream throttled or blocked this IP; say how to get out.
    local hint = ""
    if tostring(first_err):find("403", 1, true) or tostring(first_err):find("429", 1, true) then
      hint = " (keyless jina access is rate-limited per IP and can be blocked; set JINA_API_KEY to authenticate, or retry later)"
    end
    return nil, "web.search failed: " .. first_err .. hint
  end

  -- RF-52: relevance guard -- drop anomaly/ads blocks that carry none of the
  -- query tokens (4+ chars); the search must return useful results or fewer,
  -- never junk.
  local tokens = {}
  for tok in (a.query:lower()):gmatch("[%a%d_]+") do
    if #tok >= 4 then tokens[#tokens + 1] = tok end
  end
  local kept = {}
  if #tokens > 0 then
    for _, res in ipairs(results) do
      local hay = ((res.title or "") .. " " .. (res.snippet or "")):lower()
      local hit = false
      for _, tok in ipairs(tokens) do
        if hay:find(tok, 1, true) then hit = true break end
      end
      if hit then kept[#kept + 1] = res end
    end
  else
    kept = results
  end
  local n = math.min(math.floor(a.n or 10), #kept)
  for i = n + 1, #kept do kept[i] = nil end
  if #kept == 0 then return nil, "web.search: no results relevant to '" .. (a.query:sub(1, 60)) .. "' (SERP anomaly?)" end
  return kept
end)

helpers.def("web", "download", "Download a URL to a file via curl: returns the file path.", {
  { name = "url", type = "string", required = true },
  { name = "path", type = "string", required = true, desc = "destination (absolute or project-relative)" },
  { name = "timeout", type = "number" },
}, function(a)
  local has, _ = _G.sh.has("curl")
  if not has then return nil, "web.download requires external 'curl' (see docs/HELPERS_TO_MODIFY.md)" end
  local p = U.resolve_path(a.path)
  local _, code = _G.sh.run("curl -sS -m " .. (a.timeout or 60) .. " -o " .. U.shell_quote(p) .. " " .. U.shell_quote(a.url))
  if code ~= 0 then return nil, "download failed (curl exit " .. code .. ")" end
  return p, nil
end)

helpers.def("web", "_html_to_text", "Extract {title, description, headings, paragraphs, links} from an HTML document.", {
  { name = "html", type = "string", required = true },
}, function(a)
  local s = a.html
  local out = { headings = {}, paragraphs = {}, links = {} }
  out.title = html_unescape(s:match("<title[^>]*>(.-)</title>") or "")
  local ma = s:match('<meta[^>]*name="description"[^>]*content="([^"]*)"[^>]*>')
    or s:match('<meta[^>]*content="([^"]*)"[^>]*name="description"[^>]*>')
  out.description = ma and html_unescape(ma) or ""
  for lvl, inner in s:gmatch('<h([123])[^>]*>(.-)</h%1>') do
    local t = html_unescape(inner):gsub("<[^>]*>", " "):gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
    if t ~= "" then out.headings[#out.headings + 1] = { level = tonumber(lvl), text = t } end
  end
  for inner in s:gmatch('<p[^>]*>(.-)</p>') do
    local t = html_unescape(inner):gsub("<[^>]*>", " "):gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
    if t ~= "" then out.paragraphs[#out.paragraphs + 1] = t end
  end
  for href, txt in s:gmatch('<a[^>]*href="([^"]+)"[^>]*>(.-)</a>') do
    local t = html_unescape(txt):gsub("<[^>]*>", ""):gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
    local h = html_unescape(href)
    if h:match("^https?://") and t ~= "" then
      out.links[#out.links + 1] = { url = h, text = t }
    end
  end
  return out
end)

helpers.def("web", "_md_assemble", "Assemble a structured markdown research document from search results and parsed pages.", {
  { name = "query", type = "string", required = true },
  { name = "results", type = "table", required = true },
  { name = "pages", type = "table", required = true },
}, function(a)
  local q = a.query
  local results = a.results or {}
  local pages = a.pages or {}
  local function esc(t) return (tostring(t):gsub("%[", "\\["):gsub("%]", "\\]")) end
  local function clean(t) return (tostring(t or ""):gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")) end
  local md = {}
  md[#md + 1] = "# " .. q
  md[#md + 1] = ""
  md[#md + 1] = "> Generated by `web.report` (luarepl helper) | search results: " .. #results .. " | pages fetched: " .. #pages
  md[#md + 1] = ""
  md[#md + 1] = "## Summary"
  for i = 1, math.min(5, #results) do
    local sn = clean(results[i].snippet):sub(1, 240)
    if sn ~= "" then md[#md + 1] = "- " .. sn end
  end
  md[#md + 1] = ""
  md[#md + 1] = "## Search Results"
  for i, r in ipairs(results) do
    md[#md + 1] = ("%d. [%s](%s) — %s"):format(i, esc(r.title), r.url, clean(r.snippet):sub(1, 200))
  end
  md[#md + 1] = ""
  if #pages > 0 then
    md[#md + 1] = "## Deep Dive (fetched pages)"
    for _, p in ipairs(pages) do
      md[#md + 1] = ""
      md[#md + 1] = "### " .. (clean(p.title) ~= "" and clean(p.title) or p.url)
      md[#md + 1] = "**URL:** " .. p.url
      if clean(p.description) ~= "" then md[#md + 1] = "**Description:** " .. clean(p.description):sub(1, 300) end
      for _, para in ipairs(p.paragraphs or {}) do
        if #clean(para) > 60 then
          md[#md + 1] = ""
          md[#md + 1] = "> " .. clean(para):sub(1, 400)
          break
        end
      end
      local hs = p.headings or {}
      if #hs > 0 then
        md[#md + 1] = ""
        md[#md + 1] = "**Page headings:**"
        for i = 1, math.min(8, #hs) do
          md[#md + 1] = ("- %s"):format(clean(hs[i].text):sub(1, 120))
        end
      end
    end
    md[#md + 1] = ""
  end
  md[#md + 1] = "## References"
  local seen = {}
  local refs = {}
  for _, r in ipairs(results) do
    if r.url and not seen[r.url] then seen[r.url] = true; refs[#refs + 1] = { t = r.title, u = r.url } end
  end
  for _, p in ipairs(pages) do
    for _, l in ipairs(p.links or {}) do
      if l.url and not seen[l.url] then seen[l.url] = true; refs[#refs + 1] = { t = l.text, u = l.url } end
    end
  end
  for _, rf in ipairs(refs) do
    md[#md + 1] = ("- [%s](%s)"):format(esc(rf.t), rf.u)
  end
  return table.concat(md, "\n") .. "\n"
end)

helpers.def("web", "report", "Search the web and return a structured markdown research document (summary, results, deep dive, references). Requires curl.", {
  { name = "query", type = "string", required = true },
  { name = "n", type = "number", desc = "max pages to fetch (default 3)" },
  { name = "results", type = "number", desc = "search results to use (default 8)" },
}, function(a)
  local sr, serr = _G.web.search(a.query, math.floor(a.results or 8))
  if serr then return nil, "web.report: search failed: " .. serr end
  local pages = {}
  local n = math.min(math.floor(a.n or 3), #sr)
  for i = 1, n do
    local url = sr[i].url
    if url:match("^https?://") then
      local body, err
      local parsed = nil
      -- jina reader first: follows redirect/cookie-gated URLs (e.g. Bing ck/a), returns text/markdown
      body, err = _G.web.fetch("https://r.jina.ai/" .. url, { timeout = 30 })
      if not err and body and #body > 200 then
        local jtitle = body:match("^Title: ([^\n]+)")
        local jurl = body:match("URL Source: ([^\n]+)")
        parsed = {
          title = jtitle and html_unescape(jtitle) or "",
          description = "",
          headings = {},
          paragraphs = {},
          links = {},
        }
        for line in (body .. "\n"):gmatch("(.-)\n") do
          if #line > 40 then parsed.paragraphs[#parsed.paragraphs + 1] = line end
          if #parsed.paragraphs >= 6 then break end
        end
        if jurl then parsed.links[#parsed.links + 1] = { url = jurl, text = "URL Source" } end
        pages[#pages + 1] = {
          url = url,
          title = parsed.title ~= "" and parsed.title or sr[i].title or url,
          description = parsed.description or "",
          headings = parsed.headings,
          paragraphs = parsed.paragraphs,
          links = parsed.links,
        }
      else
        body, err = _G.web.fetch(url, { timeout = 15 })
        if not err and body then
          parsed = _G.web._html_to_text(body)
          if #(parsed.paragraphs or {}) > 0 or parsed.description ~= "" then
            pages[#pages + 1] = {
              url = url,
              title = parsed.title ~= "" and parsed.title or sr[i].title or url,
              description = parsed.description or "",
              headings = parsed.headings,
              paragraphs = parsed.paragraphs,
              links = parsed.links,
            }
          end
        end
      end
    end
  end
  return _G.web._md_assemble(a.query, sr, pages)
end)

-- RF-65: url_parse / rss_lite / politeness_delay
helpers.def("web", "url_parse", "Split a URL into {scheme, host, path, query}. Returns nil+err for malformed input.", {
  { name = "url", type = "string", required = true },
}, function(a)
  local u = tostring(a.url)
  local scheme, rest = u:match("^([%w+%-]+)://(.*)$")
  if not scheme then return nil, "web.url_parse: missing scheme" end
  local host, pathq = rest:match("^([^/]*)(.*)$")
  local path, query = pathq:match("^([^?]*)(%?.*)$")
  if not path then path = pathq or "/"; query = "" end
  if path == "" then path = "/" end
  return { scheme = scheme, host = host, path = path, query = query or "" }
end)

helpers.def("web", "rss_lite", "Parse RSS/Atom items into {title, link, description}[] (fixture-safe, no network).", {
  { name = "xml", type = "string", required = true },
}, function(a)
  local out = {}
  local xml = tostring(a.xml)
  local pos = 1
  while true do
    local s = xml:find("<item>", pos, true) or xml:find("<entry>", pos, true)
    if not s then break end
    local e = xml:find("</item>", s, true) or xml:find("</entry>", s, true)
    if not e then break end
    local block = xml:sub(s, e - 1)
    local title = block:match("<title>([^<]*)</title>") or block:match("<title[^>]*>([^<]*)</title>") or ""
    local link = block:match("<link>([^<]*)</link>") or block:match('<link[^>]*href="([^"]*)"') or ""
    local desc = block:match("<description>([^<]*)</description>") or ""
    out[#out + 1] = { title = title, link = link, description = desc }
    pos = e + 1
  end
  return out
end)

helpers.def("web", "politeness_delay", "Enforce a minimum gap (ms) between probes; sleeps when needed.", {
  { name = "ms", type = "number", required = true },
}, function(a)
  local ms = math.max(0, math.floor(a.ms or 0))
  local last = _G.__LUAREPL_WEB_LAST or 0
  local now_ms = os.time() * 1000
  local gap = now_ms - last
  if last > 0 and gap < ms then _G.time.sleep_ms(ms - gap) end
  _G.__LUAREPL_WEB_LAST = os.time() * 1000
  return true
end)

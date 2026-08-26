-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- mcp
local function mcp_config_files()
  local files = {}
  local r = U.root_path()
  if r and r ~= "." then files[#files + 1] = r .. "/.pi/mcp.json" end
  local home = os.getenv("HOME")
  if home then files[#files + 1] = home .. "/.pi/agent/mcp.json" end
  return files
end

local function mcp_load()
  local servers = {}
  for _, fp in ipairs(mcp_config_files()) do
    local f = io.open(fp, "rb")
    if f then
      local s = f:read("a")
      f:close()
      local cfg, err = HELPERS_IMPL.json_decode(s)
      if not err and cfg and cfg.mcpServers then
        for name, sv in pairs(cfg.mcpServers) do
          servers[name] = { name = name, type = sv.type or "stdio", scope = fp, url = sv.url }
        end
      end
    end
  end
  return servers
end

local function mcp_bridge_cmd()
  return _G.LUAREPL_MCP_BRIDGE or ""
end

local function mcp_run(cmdline)
  local b = mcp_bridge_cmd()
  if b == "" then return nil, "MCP bridge not configured (LUAREPL_MCP_BRIDGE missing)" end
  local out, code = _G.sh.run(b .. " " .. cmdline)
  if code ~= 0 then return nil, "mcp bridge failed (exit " .. code .. "): " .. (out or ""):sub(1, 400) end
  local res, jerr = json.decode(out)
  if jerr then return nil, "mcp bridge returned invalid JSON: " .. jerr end
  if not res.ok then return nil, res.error or "mcp bridge error" end
  return res, nil
end

helpers.def("mcp", "servers", "List MCP servers from project .pi/mcp.json + ~/.pi/agent/mcp.json.", {}, function()
  local out = {}
  for _, sv in pairs(mcp_load()) do out[#out + 1] = sv end
  table.sort(out, function(a, b) return a.name < b.name end)
  return out
end)

helpers.def("mcp", "tools", "List tools of a stdio MCP server (one-shot JSON-RPC via node bridge).", {
  { name = "server", type = "string", required = true },
}, function(a)
  local res, err = mcp_run("tools " .. U.shell_quote(a.server) .. " --project " .. U.shell_quote(U.root_path()))
  if err then return nil, err end
  return res.result and res.result.tools
end)

helpers.def("mcp", "call", "Call a tool on a stdio MCP server (one-shot JSON-RPC via node bridge).", {
  { name = "server", type = "string", required = true },
  { name = "tool", type = "string", required = true },
  { name = "args", type = "table", desc = "tool arguments (optional)" },
}, function(a)
  local tmp = os.tmpname()
  local f = io.open(tmp, "w")
  if not f then return nil, "cannot write temp args file" end
  local enc = json.encode(a.args or {})
  f:write(enc)
  f:close()
  local res, err = mcp_run("call " .. U.shell_quote(a.server) .. " " .. U.shell_quote(a.tool) .. " " .. U.shell_quote(tmp) .. " --project " .. U.shell_quote(U.root_path()))
  os.remove(tmp)
  if err then return nil, err end
  return res.result
end)


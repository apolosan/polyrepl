-- <category> helpers (RF-59) — RLM primitives. Pure Lua stdlib.
local helpers = _G.helpers

helpers.def("rlm", "chunk", "Slice text into overlapping chunks by lines or bytes ({lines=n|bytes=n, overlap=n}).", {
  { name = "text", type = "string", required = true },
  { name = "opts", type = "table", desc = "{ lines=n or bytes=n, overlap=n }" },
}, function(a)
  local s = tostring(a.text)
  local opts = a.opts or {}
  local overlap = math.floor(opts.overlap or 0)
  local chunks = {}
  if opts.lines then
    local lines = {}
    for line in (s .. "\n"):gmatch("(.-)\n") do lines[#lines + 1] = line end
    if lines[#lines] == "" then lines[#lines] = nil end
    local n = math.floor(opts.lines)
    local start = 1
    while start <= #lines do
      local stop = math.min(start + n - 1, #lines)
      chunks[#chunks + 1] = table.concat(lines, "\n", start, stop)
      if stop == #lines then break end
      local next_start = stop - overlap + 1
      if next_start <= start then next_start = stop end
      start = next_start
    end
    if #lines > 0 and chunks[#chunks] == nil then chunks[1] = s end
  elseif opts.bytes then
    local n = math.floor(opts.bytes)
    local start = 1
    while start <= #s do
      local stop = math.min(start + n - 1, #s)
      chunks[#chunks + 1] = s:sub(start, stop)
      if stop == #s then break end
      start = stop - overlap + 1
    end
  else
    return nil, "rlm.chunk: opts.lines or opts.bytes required"
  end
  return chunks
end)

helpers.def("rlm", "sliding_window", "View windows of size k over a sequence.", {
  { name = "seq", type = "table", required = true },
  { name = "k", type = "number", required = true },
}, function(a)
  local seq = a.seq or {}
  local k = math.floor(a.k or 2)
  local out = {}
  if k < 1 then return nil, "rlm.sliding_window: k must be >= 1" end
  for i = 1, #seq - k + 1 do
    local win = {}
    for j = 0, k - 1 do win[j + 1] = seq[i + j] end
    out[#out + 1] = win
  end
  return out
end)

helpers.def("rlm", "map_reduce", "Fold slices through mapfn (item) then mergefn (acc, mapped); first mapped value seeds the accumulator.", {
  { name = "slices", type = "table", required = true },
  { name = "mapfn", type = "function", required = true },
  { name = "mergefn", type = "function", required = true },
}, function(a)
  local acc = nil
  local started = false
  for _, slice in ipairs(a.slices or {}) do
    local okm, mapped = pcall(a.mapfn, slice)
    if not okm then return nil, "rlm.map_reduce: mapfn failed: " .. tostring(mapped) end
    if not started then acc = mapped; started = true
    else acc = a.mergefn(acc, mapped) end
  end
  return acc
end)

helpers.def("rlm", "checkpoint", "Persist a job's progress step in AGENT_STATE (resumable RLM jobs).", {
  { name = "job", type = "string", required = true },
  { name = "step", type = "number", required = true },
}, function(a)
  AGENT_STATE.rlm_checkpoints = AGENT_STATE.rlm_checkpoints or {}
  AGENT_STATE.rlm_checkpoints[a.job] = math.floor(a.step)
  return true
end)

helpers.def("rlm", "checkpoint_get", "Read the persisted step of a job (nil when absent).", {
  { name = "job", type = "string", required = true },
}, function(a)
  local cps = AGENT_STATE.rlm_checkpoints or {}
  return cps[a.job]
end)

helpers.def("rlm", "budget_track", "Measure {bytes, lines} of a turn output for the observability contract.", {
  { name = "output", type = "string", required = true },
}, function(a)
  local s = tostring(a.output)
  local n = select(2, s:gsub("\n", "\n"))
  if s ~= "" and not s:find("\n", 1, true) then n = 1 end
  return { bytes = #s, lines = n }
end)

-- [reinforcement] POLICY (RF-160): the harness computes a [reinforcement] [score:+N]
-- sub-section inside every [REFLECTION] block — that score IS the quality indicator
-- for the turn (positive = work landed cleanly; negative = failure or regression).
-- This helper documents the rule so the agent maximises the score by default.
helpers.def("rlm", "reinforcement_target", "POLICY (RF-160): the [reinforcement] score inside [REFLECTION] is the harness's quality indicator for the turn. Maximise it by (1) shipping all related tests green (no .skip, no 99%), (2) keeping tsc/build at 0 errors and 0 warnings, (3) producing only what was asked (least-change), (4) validating gates before declaring done, (5) one concise reply with no self-analysis. Use this helper to read the live target before any destructive action.", {
  { name = "intent", type = "string", required = false, desc = "Optional 'why' string logged alongside the constant." },
}, function(a)
  AGENT_STATE.rlm_target = AGENT_STATE.rlm_target or { score = "+9", gate = "vitest=100% + tsc=0 + build=0" }
  if a and a.intent then AGENT_STATE.rlm_target.last_intent = tostring(a.intent) end
  return AGENT_STATE.rlm_target
end)

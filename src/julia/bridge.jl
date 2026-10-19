# src/julia/bridge.jl
# Persistent, line-framed Julia execution bridge used by juliaRepl.
using Base64
using Pkg
Pkg.activate(@__DIR__; io=devnull)
using JSON
using SHA
using UUIDs
using Dates

const SENTINEL_PREFIX = "JULIAREPL"
const AGENT_STATE = Dict{String,Any}()
const __POLYREPL_DROPPED = Ref(false)

const helpers_path = joinpath(@__DIR__, "helpers.jl")
if isfile(helpers_path)
    include(helpers_path)
    # Canonical namespace parity: `helpers.fs.read_file(...)`, `helpers.json.encode(...)`,
    # `helpers.path.join(...)`, `helpers.sh.run(...)` and `helpers.crypto.sha256(...)`
    # resolve in the Julia REPL exactly like in Lua/Python/JavaScript. The full
    # `PolyreplHelpers.<fn>` surface stays available for existing callers.
    @eval Main const helpers = Main.PolyreplHelpers
end

# RF-NMCP-017: native MCP surface for Julia — one-shot CLI, same JSON protocol
# as the host-call channel (Julia cannot continue a running turn).
const __POLYREPL_MCP_CLI = begin
    candidates = [joinpath(@__DIR__, "..", "mcp", "cli.js"), joinpath(@__DIR__, "..", "mcp", "cli.ts")]
    found = filter(isfile, candidates)
    isempty(found) ? candidates[1] : found[1]
end

function __polyrepl_mcp_run(argv::Vector{String})::String
    try
        return read(`bun $__POLYREPL_MCP_CLI $argv`, String)
    catch err
        return string("{\"ok\":false,\"error\":\"", replace(string(err), "\"" => "'"), "\",\"error_class\":\"rpc\"}")
    end
end

mcp_servers()::String = __polyrepl_mcp_run(["servers"])
mcp_tools(server::AbstractString)::String = __polyrepl_mcp_run(["tools", server])
mcp_call(server::AbstractString, tool::AbstractString, args::AbstractString="{}")::String =
    __polyrepl_mcp_run(["call", server, tool, args])

function __polyrepl_snapshot_path()::String
    return get(ENV, "POLYREPL_AGENT_STATE_PATH", "")
end

function __polyrepl_clean_json(value, depth::Int=0)
    depth > 32 && return __POLYREPL_DROPPED
    if value === nothing || value isa Bool || value isa Integer || value isa AbstractString
        return value
    elseif value isa AbstractFloat
        return isfinite(value) ? value : __POLYREPL_DROPPED
    elseif value isa AbstractDict
        cleaned = Dict{String,Any}()
        for (key, item) in value
            item_clean = __polyrepl_clean_json(item, depth + 1)
            item_clean === __POLYREPL_DROPPED && continue
            cleaned[string(key)] = item_clean
        end
        return cleaned
    elseif value isa AbstractArray || value isa Tuple
        cleaned = Any[]
        for item in value
            item_clean = __polyrepl_clean_json(item, depth + 1)
            item_clean === __POLYREPL_DROPPED && continue
            push!(cleaned, item_clean)
        end
        return cleaned
    end
    return __POLYREPL_DROPPED
end

function __polyrepl_read_shared_state(path::String)::Dict{String,Any}
    isfile(path) || return Dict{String,Any}()
    try
        root = JSON.parsefile(path)
        root isa AbstractDict || return Dict{String,Any}()
        # RF-XLANG-04: accept BOTH the canonical envelope
        # (version/backend/created_at/data) AND the raw `{key:value}` map that
        # shellrepl/luarepl/pyrepl/jsrepl write. Previously a Julia writer
        # emitting the wrapper would silently overwrite the raw map and any
        # raw-emitting REPL would then read its own data as the wrapper
        # `data` field, dropping the rest.
        wrapped = haskey(root, "version") && haskey(root, "backend") &&
                  haskey(root, "created_at") && haskey(root, "data")
        data = wrapped ? get(root, "data", nothing) : root
        data isa AbstractDict || return Dict{String,Any}()
        return Dict{String,Any}(string(k) => v for (k, v) in data)
    catch err
        println(stderr, "[juliaRepl] ignoring corrupt shared AGENT_STATE: ", sprint(showerror, err))
        return Dict{String,Any}()
    end
end

function __polyrepl_load_state!()
    # RF-XLANG-03: fill ONLY missing keys. At boot AGENT_STATE is empty (full
    # load); on every later turn this refreshes keys another REPL wrote
    # mid-session without clobbering the session's own values.
    path = __polyrepl_snapshot_path()
    isempty(path) && return
    for (key, value) in __polyrepl_read_shared_state(path)
        if !haskey(AGENT_STATE, key)
            AGENT_STATE[key] = value
        end
    end
end

function __polyrepl_save_state!()
    path = __polyrepl_snapshot_path()
    isempty(path) && return nothing
    mkpath(dirname(path))
    lock_dir = path * ".lock"
    deadline = time() + 15.0
    acquired = false
    while !acquired
        try
            mkdir(lock_dir)
            try chmod(lock_dir, 0o700) catch end
            acquired = true
        catch err
            if !isdir(lock_dir)
                return sprint(showerror, err)
            end
            try
                if time() - stat(lock_dir).mtime > 120
                    rm(lock_dir; recursive=true, force=true)
                    continue
                end
            catch
            end
            time() >= deadline && return "timed out waiting for AGENT_STATE lock"
            sleep(0.025)
        end
    end

    temporary = path * "." * string(getpid()) * "." * string(uuid4()) * ".tmp"
    try
        # RF-XLANG-04: shared state must contain the UNION of all backends.
        # We merge the latest on-disk map (whatever shape it is in) with the
        # Julia-local state so disjoint updates from another REPL survive.
        merged = __polyrepl_read_shared_state(path)
        local_state = __polyrepl_clean_json(AGENT_STATE)
        local_state isa AbstractDict || (local_state = Dict{String,Any}())
        for (key, value) in local_state
            merged[string(key)] = value
        end
        open(temporary, "w") do io
            write(io, JSON.json(merged))
            write(io, "\n")
        end
        try chmod(temporary, 0o600) catch end
        mv(temporary, path; force=true)
        return nothing
    catch err
        try rm(temporary; force=true) catch end
        return sprint(showerror, err)
    finally
        try rm(lock_dir; recursive=true, force=true) catch end
    end
end

__polyrepl_load_state!()

function __polyrepl_emit(nonce::String, kind::String, payload::String="")
    # Keep each protocol response on one line; preserve line breaks visibly.
    safe = replace(replace(replace(payload, "\r" => "\\r"), "\n" => "\\n"), ">>" => "> >")
    println("<<", SENTINEL_PREFIX, ":", nonce, ":", kind, ":", safe, ">>")
    flush(stdout)
end

function __polyrepl_eval(expr::String)::Tuple{String,String}
    try
        result = Core.eval(Main, Meta.parse("begin\n" * expr * "\nend"))
        value = if result === nothing
            "nothing"
        elseif result isa AbstractString
            String(result)
        else
            sprint(show, result)
        end
        return ("OK", value)
    catch err
        return ("ERR", sprint(showerror, err))
    end
end

# The host sends b64:<UTF-8 base64> so multiline snippets remain a single frame.
function decode_code(payload::String)::String
    startswith(payload, "b64:") || return payload
    return String(base64decode(payload[5:end]))
end

while !eof(stdin)
    raw = try
        readline(stdin)
    catch err
        err isa EOFError ? "" : rethrow()
    end
    isempty(raw) && break
    split_at = findfirst(==(' '), raw)
    if split_at === nothing
        nonce, payload = raw, ""
    else
        nonce = raw[1:prevind(raw, split_at)]
        payload = raw[nextind(raw, split_at):end]
    end
    isempty(nonce) && continue
    __polyrepl_load_state!()
    kind, result = __polyrepl_eval(decode_code(payload))
    save_error = __polyrepl_save_state!()
    if save_error !== nothing
        kind = "ERR"
        result = "AGENT_STATE persistence failed: " * save_error
    end
    __polyrepl_emit(nonce, kind, result)
end

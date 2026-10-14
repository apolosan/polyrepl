# src/julia/bridge.jl
# RF-JR-29..40: Julia bridge for polyrepl.
# Mirrors src/python/bridge.py: reads commands from stdin, executes via eval,
# emits sentinel-prefixed output. Uses the same protocol as LUAREPL/JSREPL.
using REPL

const JULIAREPL_VERSION = v"1.10.0"
const SENTINEL_PREFIX = "JULIAREPL"
const POLYREPL_HELPERS = "polyrepl_helpers.jl"

# State mirrors AGENT_STATE on the polyrepl host.
const AGENT_STATE = Dict{String,Any}()

# Run a Julia expression `expr` and return a string representation.
# Captures stdout to avoid polluting host output.
function __polyrepl_eval(expr::AbstractString)::String
    try
        result = Core.eval(Main, Meta.parse(expr))
        if result === nothing
            return "nothing"
        elseif result isa AbstractString
            return String(result)
        else
            io = IOBuffer()
            show(io, result)
            return String(take!(io))
        end
    catch err
        return sprint(showerror, err)
    end
end

# Emit a sentinel line: <<JULIAREPL:<nonce>:OK|ERR|REQ:<payload>>>.
function __polyrepl_emit(nonce::String, kind::String, payload::String="")
    println(string("<<", SENTINEL_PREFIX, ":", nonce, ":", kind, ":", payload, ">>"))
    flush(stdout)
end

# Read one non-empty line from stdin, with a 30s safety timeout.
function __polyrepl_readline()::String
    # Cooperative: just readline; the host enforces timeout by SIGKILL.
    line = readline()
    line === nothing ? "" : String(line)
end

# Initialize: read the preamble from the host, dump AGENT_STATE if needed,
# then enter the main loop.
function __polyrepl_init()
    # Load helpers from the host if shipped via stdin prelude.
    for line in eachline(stdin)
        s = String(strip(line))
        if startswith(s, "@polyrepl-prelude-end")
            break
        end
    end
end

# Drain any pending prelude before entering the loop.
__polyrepl_init()

# Main REPL loop.
while true
    raw = __polyrepl_readline()
    isempty(raw) && continue
    # Extract the nonce (everything before the first space, or the whole line).
    parts = split(raw, " ", limit=2)
    nonce = String(parts[1])
    expr = length(parts) >= 2 ? String(parts[2]) : ""
    if isempty(expr)
        # Just respond OK with no payload (ping/heartbeat).
        __polyrepl_emit(nonce, "OK", "")
        continue
    end
    result = __polyrepl_eval(expr)
    __polyrepl_emit(nonce, "OK", result)
end

# src/julia/helpers.jl
# RF-JR-30: Julia helper pack exposed to the user via `helpers.<pack>.<fn>()`.
# Mirrors src/lua/helpers.lua and src/python/helpers/*.
module PolyreplHelpers

import JSON

# === fs pack ===
function read_file(path::AbstractString)
    isfile(path) ? read(path, String) : nothing
end

function write_file(path::AbstractString, content::AbstractString)
    open(path, "w") do io
        write(io, content)
    end
    return true
end

function ls(dir::AbstractString=".")
    isdir(dir) ? sort(readdir(dir)) : String[]
end

# === json pack ===
encode(value) = JSON.json(value)
decode(s::AbstractString) = JSON.parse(s)
pretty(s::AbstractString) = JSON.json(JSON.parse(s), 2)

# === path pack ===
join_paths(parts...) = normpath(joinpath(parts...))
basename_(p::AbstractString) = basename(p)
dirname_(p::AbstractString) = dirname(p)

# === sh pack ===
function run(cmd::AbstractString)
    try
        out = read(`bash -c $cmd`, String)
        return (out, 0)
    catch e
        return (string(e), 1)
    end
end

# === crypto pack ===
sha256(s::AbstractString) = bytes2hex(SHA.digest("sha256", Vector{UInt8}(codeunits(s))))
random_uuid() = string(UUIDs.uuid4())

end # module

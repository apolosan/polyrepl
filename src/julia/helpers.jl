# src/julia/helpers.jl
# Julia helper pack. Third-party JSON is pinned in the adjacent Project.toml.
module PolyreplHelpers
using JSON
using SHA
using UUIDs
using Dates

function read_file(path::AbstractString)
    isfile(path) ? read(path, String) : nothing
end
function write_file(path::AbstractString, content::AbstractString)
    open(path, "w") do io
        write(io, content)
    end
    true
end
ls(dir::AbstractString=".") = isdir(dir) ? sort(readdir(dir)) : String[]
encode(value) = JSON.json(value)
decode(s::AbstractString) = JSON.parse(s)
pretty(s::AbstractString) = JSON.json(JSON.parse(s), 2)
join_paths(parts...) = normpath(joinpath(parts...))
basename_(p::AbstractString) = basename(p)
dirname_(p::AbstractString) = dirname(p)
function run(cmd::AbstractString)
    try
        out = read(pipeline(Cmd(["bash", "-c", cmd])), String)
        return (out, 0)
    catch e
        return (sprint(showerror, e), 1)
    end
end
sha256(s::AbstractString) = bytes2hex(SHA.sha256(codeunits(s)))
random_uuid() = string(UUIDs.uuid4())
end # module PolyreplHelpers

# src/julia/helpers.jl
# Julia helper pack. Third-party JSON is pinned in the adjacent Project.toml.
# Canonical cross-REPL names (src/repl/helper-catalog.ts) are grouped into the
# `fs`, `json`, `path`, `sh` and `crypto` named tuples at the bottom of this
# module so `helpers.fs.read_file(...)` resolves in the Julia REPL exactly like
# it does in Lua/Python/JavaScript.
module PolyreplHelpers
using JSON
using SHA
using UUIDs
using Dates
using Random

function read_file(path::AbstractString)
    isfile(path) ? read(path, String) : nothing
end
function write_file(path::AbstractString, content::AbstractString)
    mkpath(dirname(path))
    open(path, "w") do io
        write(io, content)
    end
    true
end
file_exists(path::AbstractString) = ispath(path)
mkdir_p(path::AbstractString) = (mkpath(path); true)
ls(dir::AbstractString=".") = isdir(dir) ? sort(readdir(dir)) : String[]
encode(value) = JSON.json(value)
decode(s::AbstractString) = JSON.parse(s)
pretty(s::AbstractString) = JSON.json(JSON.parse(s), 2)
join_paths(parts...) = normpath(joinpath(parts...))
basename_(p::AbstractString) = basename(p)
dirname_(p::AbstractString) = dirname(p)

# RF-HLP-CORE-04: stdout and the REAL exit code survive a non-zero exit.
function run(cmd::AbstractString)
    out = IOBuffer()
    try
        p = Base.run(pipeline(ignorestatus(Cmd(["bash", "-c", cmd])); stdout=out))
        return (String(take!(out)), p.exitcode)
    catch e
        return (sprint(showerror, e), 127)
    end
end

# Canonical (value, err) contract for the `helpers.*` namespace; the bare names keep their
# historical behavior (nothing / throw) for existing callers.
function read_file_checked(p::AbstractString)
    isfile(p) || return (nothing, "not a file: " * p)
    try
        return (read(p, String), nothing)
    catch e
        return (nothing, sprint(showerror, e))
    end
end
function write_file_safe(p::AbstractString, c::AbstractString)
    try
        return write_file(p, c)
    catch
        return false
    end
end
function decode_checked(s::AbstractString)
    try
        return (JSON.parse(s), nothing)
    catch e
        return (nothing, sprint(showerror, e))
    end
end

# Canonical sh.has: capability detection without spawning a shell.
function sh_has(bin::AbstractString)
    isempty(bin) && return false
    for dir in split(get(ENV, "PATH", ""), ':')
        isempty(dir) && continue
        candidate = joinpath(dir, bin)
        if isfile(candidate) && (uperm(candidate) & 0x01) != 0
            return true
        end
    end
    return false
end

sha256(s::AbstractString) = bytes2hex(SHA.sha256(codeunits(s)))
sha512(s::AbstractString) = bytes2hex(SHA.sha512(codeunits(s)))
random_uuid() = string(UUIDs.uuid4())
function random_bytes(n::Integer)
    n = Int(n)
    (n < 1 || n > 65536) && throw(ArgumentError("crypto.random_bytes: n out of range (1..65536)"))
    return rand(RandomDevice(), UInt8, n)
end

# Canonical pack namespaces: `helpers.fs.read_file`, `helpers.json.encode`, ...
const fs = (
    read_file=read_file_checked,
    write_file=write_file_safe,
    exists=file_exists,
    ls=ls,
    mkdir_p=mkdir_p,
)
const json = (encode=encode, decode=decode_checked, pretty=pretty)
const path = (join=join_paths, basename=basename_, dirname=dirname_)
const sh = (run=run, has=sh_has)
const crypto = (sha256=sha256, sha512=sha512, random_uuid=random_uuid, random_bytes=random_bytes)

# Discovery surface (parity with helpers.list/search/help/catalog in Lua/Python/JS).
const _CATALOG = [
    ("fs.read_file", "Read a UTF-8 text file; returns (content, err)."),
    ("fs.write_file", "Write a UTF-8 text file; true, or false on failure."),
    ("fs.exists", "True when the path exists."),
    ("fs.ls", "List directory entries."),
    ("fs.mkdir_p", "Create a directory recursively."),
    ("json.encode", "Encode a value to JSON."),
    ("json.decode", "Decode a JSON string; returns (value, err)."),
    ("json.pretty", "Pretty-print JSON."),
    ("path.join", "Join path parts."),
    ("path.basename", "Last path component."),
    ("path.dirname", "Directory part of a path."),
    ("sh.run", "Run a shell command; returns (stdout, exit_code)."),
    ("sh.has", "True when the executable is on PATH."),
    ("crypto.sha256", "SHA-256 hex digest of a string."),
    ("crypto.sha512", "SHA-512 hex digest of a string."),
    ("crypto.random_uuid", "RFC-4122 version 4 UUID."),
    ("crypto.random_bytes", "n cryptographically secure random bytes."),
]

list() = [name for (name, _) in _CATALOG]
function catalog()
    io = IOBuffer()
    current = ""
    for (name, summary) in _CATALOG
        pack = split(name, '.')[1]
        if pack != current
            current = pack
            println(io, "[", pack, "]")
        end
        println(io, "  ", name, " - ", summary)
    end
    return String(take!(io))
end
function search(keyword::AbstractString)
    kw = lowercase(String(keyword))
    return [name for (name, summary) in _CATALOG if occursin(kw, lowercase(name)) || occursin(kw, lowercase(summary))]
end
function help(name::AbstractString)
    for (entry, summary) in _CATALOG
        entry == name && return "[" * entry * "] " * summary
    end
    return "unknown helper '" * name * "'"
end
end # module PolyreplHelpers

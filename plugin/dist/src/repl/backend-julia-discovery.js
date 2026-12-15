// src/repl/backend-julia-discovery.ts
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// Resolve Julia executables on PATH and validate them with a bounded version probe.
import { spawn } from "node:child_process";
import { access, stat } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
const DEFAULT_TIMEOUT_MS = 2_000;
function candidates(input) {
    if (isAbsolute(input) || input.includes("/") || input.includes("\\"))
        return [input];
    return (process.env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, input));
}
export async function discoverJulia(opts) {
    const timeoutMs = opts.probeTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    const seen = new Set();
    for (const input of opts.paths) {
        for (const path of candidates(input)) {
            if (seen.has(path))
                continue;
            seen.add(path);
            try {
                const info = await stat(path);
                if (!info.isFile())
                    continue;
                await access(path, fsConstants.X_OK);
            }
            catch {
                continue;
            }
            const banner = await probeBinary(path, timeoutMs);
            if (banner === null)
                continue;
            const version = parseVersion(banner);
            if (version !== null)
                return { version, path };
        }
    }
    return null;
}
function probeBinary(path, timeoutMs) {
    return new Promise((resolve) => {
        let done = false;
        const child = spawn(path, ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
        let buffer = "";
        const timer = setTimeout(() => {
            if (done)
                return;
            done = true;
            try {
                child.kill("SIGKILL");
            }
            catch { /* already gone */ }
            resolve(null);
        }, timeoutMs);
        const onChunk = (chunk) => { buffer += chunk.toString("utf8"); };
        child.stdout.on("data", onChunk);
        child.stderr.on("data", onChunk);
        child.on("error", () => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            resolve(null);
        });
        child.on("close", () => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            resolve(buffer);
        });
    });
}
export function parseVersion(banner) {
    const match = banner.match(/(?:julia)\s+version\s+(\d+\.\d+(?:\.\d+)?(?:[^\s]*)?)/i);
    return match?.[1] ?? null;
}
export function juliaInitPreamble(version) {
    return [
        "#=julia=" + version + "=#",
        "if !isdefined(Main, :AGENT_STATE); @eval const AGENT_STATE = Dict{String,Any}(); end",
        "function __polyrepl_dump(p::AbstractString)",
        "  open(p, \"w\") do io",
        "    write(io, JSON.json(Dict(\"version\" => 1, \"backend\" => \"julia\", \"created_at\" => string(Dates.now()), \"data\" => AGENT_STATE)))",
        "  end",
        "  return length(AGENT_STATE)",
        "end",
    ].join("\n");
}

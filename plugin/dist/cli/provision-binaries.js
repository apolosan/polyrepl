#!/usr/bin/env node
// src/cli/provision-binaries.ts
//
// RF-BIN-POSTINSTALL: entry point used by the package `postinstall` script and
// by the detached background bootstrap. Modes:
//   --postinstall | --detach   spawn `--run` detached and exit immediately (0)
//   --run [--tool=julia|sbcl|all] [--json]  provision and log
//   --status                   print the recorded state
//   --help                     usage
//
// Contract: this process NEVER fails the parent (postinstall must not break
// `pi install`). Every error is logged under <toolchain-root>/logs/provision.log.
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleBinariesSubcommand, isAutoProvisionDisabled, provision, toolchainRoot, } from "../repl/toolchain-bootstrap.js";
const SELF = fileURLToPath(import.meta.url);
function logLine(message) {
    try {
        const root = toolchainRoot();
        if (!root)
            return;
        const dir = join(root, "logs");
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        appendFileSync(join(dir, "provision.log"), `${new Date().toISOString()} ${message}\n`, { encoding: "utf8", mode: 0o600 });
    }
    catch {
        /* logging must never fail the process */
    }
}
function parseTools(argv) {
    const arg = argv.find((value) => value.startsWith("--tool="));
    if (!arg)
        return undefined;
    const raw = arg.slice("--tool=".length).trim().toLowerCase();
    if (raw === "all" || raw === "")
        return undefined;
    if (raw === "julia")
        return ["julia"];
    if (raw === "sbcl" || raw === "lisp")
        return ["sbcl"];
    return undefined;
}
export async function main(argv = process.argv.slice(2)) {
    const args = new Set(argv);
    if (args.has("--help") || args.has("-h")) {
        process.stdout.write("usage: provision-binaries [--postinstall|--detach] [--run] [--tool=julia|sbcl|all] [--status] [--json]\n");
        return 0;
    }
    if (args.has("--postinstall") || args.has("--detach")) {
        // Background mode: opt-out aware, detached, never awaited by the parent.
        if (isAutoProvisionDisabled())
            return 0;
        try {
            const child = spawn(process.execPath, [SELF, "--run"], { detached: true, stdio: "ignore", env: process.env });
            child.unref();
            logLine("postinstall: background provisioning started");
        }
        catch (error) {
            logLine(`postinstall: failed to spawn background provisioning: ${error instanceof Error ? error.message : String(error)}`);
        }
        return 0;
    }
    if (args.has("--status")) {
        const result = await handleBinariesSubcommand(["status"]);
        logLine(`status: ${result.message.replace(/\n/g, " | ")}`);
        process.stdout.write(`${result.message}\n`);
        return 0;
    }
    // Default / --run: provision (fail-soft).
    try {
        const tools = parseTools(argv);
        const report = await provision({
            ...(tools ? { tools } : {}),
            onProgress: (event) => {
                const pct = event.fraction !== undefined ? ` ${(event.fraction * 100).toFixed(0)}%` : "";
                logLine(`${event.tool}: ${event.phase}${pct} ${event.message}`);
                if (args.has("--json"))
                    return;
            },
        });
        for (const result of report.results) {
            logLine(`${result.tool}: ${result.status}${result.path ? ` path=${result.path}` : ""}${result.reason ? ` reason=${result.reason}` : ""}`);
        }
        if (args.has("--json")) {
            process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        }
        else {
            process.stdout.write(report.results.map((result) => `${result.tool}: ${result.status}${result.path ? ` (${result.path})` : ""}${result.reason ? ` — ${result.reason}` : ""}`).join("\n") + "\n");
        }
        return 0;
    }
    catch (error) {
        logLine(`run: fatal ${error instanceof Error ? error.message : String(error)}`);
        return 0;
    }
}
if (process.argv[1] && process.argv[1] === SELF) {
    main().then((code) => process.exit(code));
}

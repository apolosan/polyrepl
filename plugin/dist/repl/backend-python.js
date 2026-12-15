// RF-79..RF-86/RF-92 (M3b, plan §3.2/§4.4): PythonBackend maps the
// InterpreterBackend seams onto the PYREPL bridge (option B): TS <--hex
// lines--> bridge.py <--ZeroMQ--> ipykernel. Discovery order (RF-79):
// PYREPL_PYTHON override -> uv-managed pinned interpreter -> system python3
// -> abort with candidates + install hint.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { withLibhubOverlay } from "./libhub-autoinstall.js";
import { buildCmdExecute, buildCmdKillKernel, buildCmdResume, } from "./jupyter-wire.js";
/** RF-79: candidate versions in descending priority (plan §3.8).
 *  RF-1014: an interpreter may lead the provisioning target set to contain an ABI-unsupported
 *  member (e.g. `tensorflow` has no cp314 wheel). That member stays in `target_set()` (RF-801) but
 *  MUST NOT block the persistence overlay: RF-806's arming gate counts only ABI-eligible targets. */
const PY_VERSIONS = ["3.14", "3.13", "3.12", "3.11"];
const IMPORT_PROBE = "import ipykernel, jupyter_client, zmq, sys; " +
    "print(sys.version.split()[0], ipykernel.__version__, jupyter_client.__version__, zmq.__version__)";
/** Python string literal quoting (JSON-style — a superset for ASCII paths). */
function pyQ(s) {
    return JSON.stringify(s);
}
/**
 * RF-PY-UVDIRS-01..03: fix uv's cache and managed-python dirs from the environment the backend
 * loaded in (uv's own XDG defaults), unless the user set them. Every uv child (probe, kernel,
 * library install) inherits them, so a later HOME change cannot cold-start uv, which would
 * re-download the interpreter and re-resolve every pinned requirement on each probe.
 */
export function pinUvDirs(env) {
    const home = env.HOME ?? "";
    env.UV_CACHE_DIR ??= path.join(env.XDG_CACHE_HOME || path.join(home, ".cache"), "uv");
    env.UV_PYTHON_INSTALL_DIR ??= path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "uv", "python");
}
if (process.env.HOME)
    pinUvDirs(process.env);
function runProbe(bin, args, timeoutMs = 25_000, signal) {
    return new Promise((resolve) => {
        const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], detached: true });
        // Own process group: SIGKILL must reach the interpreter uv spawns for the
        // probe, or that python child outlives the probe and races the teardown.
        const killTree = () => {
            try {
                if (child.pid !== undefined)
                    process.kill(-child.pid, "SIGKILL");
            }
            catch {
                /* group already gone */
            }
            try {
                child.kill("SIGKILL");
            }
            catch {
                /* already gone */
            }
        };
        let out = "";
        const timer = setTimeout(() => {
            killTree();
            resolve(null);
        }, timeoutMs);
        // RF-NARR-RES-05 round-2: the in-job resolution is abort-bound — an aborted
        // resolution (job killed at teardown) SIGKILLs the uv child instead of
        // letting it outlive the turn and race the teardown's rmdir (ENOTEMPTY).
        const onAbort = () => {
            clearTimeout(timer);
            killTree();
            resolve(null);
        };
        if (signal !== undefined) {
            if (signal.aborted) {
                onAbort();
                return;
            }
            signal.addEventListener("abort", onAbort, { once: true });
        }
        child.stdout.on("data", (b) => {
            out += b.toString("utf8");
        });
        child.on("error", () => {
            clearTimeout(timer);
            resolve(null);
        });
        child.on("close", (code) => {
            clearTimeout(timer);
            if (signal !== undefined)
                signal.removeEventListener("abort", onAbort);
            if (code !== 0)
                return resolve(null);
            const m = /^(\d+\.\d+\.\d+[^\s]*) (\S+) (\S+) (\S+)/.exec(out.trim());
            if (!m)
                return resolve(null);
            resolve({ py: m[1], ipykernel: m[2], jc: m[3], zmq: m[4] });
        });
    });
}
function commandExists(bin) {
    const pathDirs = (process.env.PATH ?? "").split(":").filter(Boolean);
    return pathDirs.some((dir) => {
        try {
            fs.accessSync(path.join(dir, bin), fs.constants.X_OK);
            return true;
        }
        catch {
            return false;
        }
    });
}
/** RF-79: the pinned manifest lives BESIDE the backend (dist/python in
 *  production, src/python in tests) — never under a caller-provided projectRoot
 *  (integration sessions run in tmpdirs). */
function requirementsTxt() {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return path.join(here, "..", "python", "requirements.txt");
}
async function defaultProbe(opts) {
    if (opts.fakeBridge) {
        const bin = process.env.PYREPL_FAKE_PYTHON ?? "python3";
        return {
            bin,
            version: "",
            args: [opts.fakeBridge, "--project-root", opts.projectRoot ?? ""],
            mode: "fake",
        };
    }
    if (opts.overrideBin) {
        const probe = await runProbe(opts.overrideBin, ["-c", IMPORT_PROBE]);
        if (!probe) {
            throw new Error(`RF-79: PYREPL_PYTHON override "${opts.overrideBin}" cannot import ` +
                `ipykernel/jupyter_client/pyzmq — install the pinned deps first ` +
                `(uv run --no-project --with-requirements ${requirementsTxt()} python -m ipykernel_launcher --version)`);
        }
        return { bin: opts.overrideBin, version: probe.py, args: [], mode: "override" };
    }
    // Always prefer uv when present. PYREPL_UV_NO_DOWNLOAD=1 tells uv to refuse
    // missing managed pythons fast (hermetic CI) — installed ones still work.
    if (commandExists("uv")) {
        const req = requirementsTxt();
        // RF-807: the verified overlay is what makes provisioning DEFINITIVE — every boot re-materialises
        // the libraries from the uv cache. A broken/absent overlay must degrade to the base requirements
        // instead of blocking the REPL, so each version is probed with the overlay first, then without it.
        const projectRoot = opts.projectRoot ?? process.cwd();
        for (const ver of PY_VERSIONS) {
            // RF-NARR-RES-05: an ABORTED probe chain must not keep spawning doomed
            // children — each spawn races the teardown's rmdir (ENOTEMPTY).
            if (opts.signal?.aborted)
                return null;
            const base = ["run", "--no-project", "--python", ver, "--with-requirements", req, "python"];
            const withOverlay = withLibhubOverlay(base, projectRoot);
            const attempts = withOverlay.length === base.length ? [base] : [withOverlay, base];
            for (const args of attempts) {
                const probe = await runProbe("uv", [...args, "-c", IMPORT_PROBE], 60_000, opts.signal);
                if (probe)
                    return { bin: "uv", version: probe.py, args, mode: "uv" };
            }
        }
    }
    if (opts.signal?.aborted)
        return null;
    const sysProbe = await runProbe("python3", ["-c", IMPORT_PROBE], 25_000, opts.signal);
    if (sysProbe)
        return { bin: "python3", version: sysProbe.py, args: [], mode: "system" };
    return null;
}
export class PythonBackend {
    language = "python";
    spawnArgsCache = [];
    lastMode = "system";
    async discover(opts = {}) {
        const result = opts.pythonProbe
            ? await opts.pythonProbe()
            : await defaultProbe({
                projectRoot: opts.projectRoot,
                overrideBin: opts.overrideBin,
                fakeBridge: opts.fakeBridge,
                // DiscoverOpts.signal is the learner-resolution abort binding: without it a
                // background uv probe outlives the reset (ENOTEMPTY on the tmpdir teardown).
                ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
            });
        if (!result) {
            throw new Error("RF-79: no usable Python interpreter found. Candidates tried: " +
                `${opts.overrideBin ? `PYREPL_PYTHON=${opts.overrideBin}` : "PYREPL_PYTHON (unset)"}, ` +
                `uv-managed ${PY_VERSIONS.join("/")} (--with-requirements ${requirementsTxt()}), ` +
                "system python3. Install hint: " +
                `uv run --no-project --with-requirements ${requirementsTxt()} ` +
                "python -m ipykernel_launcher --version");
        }
        this.spawnArgsCache = result.args;
        this.lastMode = result.mode;
        return { bin: result.bin, version: result.version, args: result.args };
    }
    spawnArgs(discovery, ctx) {
        const base = discovery?.args ?? this.spawnArgsCache ?? [];
        if (this.lastMode !== "fake" && ctx?.bridgePath) {
            // The bridge script owns the kernel; the connection file lands in kernelDir.
            return [...base, ctx.bridgePath, "--project-root", ctx.projectRoot ?? "", "--kernel-dir", ctx.kernelDir ?? ""];
        }
        return base;
    }
    /** Python source executed in the kernel via the bridge at boot. */
    preamble(opts) {
        const srcDir = opts?.pythonSrcDir ?? "";
        const helpersDir = opts?.helpersDir ?? "";
        return [
            "import sys, os, json, ast as _ast, binascii as _b",
            // RF-NMCP-005: the helper pack `json` shadows the stdlib in the kernel
            // namespace AFTER helpers load; keep a private stdlib alias from boot.
            "import json as _polyrepl_json",
            "sys.path.insert(0, " + pyQ(srcDir) + ")",
            "sys.path.insert(0, " + pyQ(helpersDir) + ")",
            "",
            "AGENT_STATE = {}",
            "import pyrepl_state as _pyrepl_state  # src/python/pyrepl_state.py",
            "",
            "def PYREPL_DUMP(path):",
            "    return _pyrepl_state.dump_state(path, AGENT_STATE)",
            "",
            "def PYREPL_JSON_DUMP(path):",
            "    return _pyrepl_state.dump_state_json(path, AGENT_STATE)",
            "",
            "def PYREPL_RESTORE(path, json_path=None, json_wins=False):",
            "    global AGENT_STATE",
            "    AGENT_STATE = _pyrepl_state.restore_state(path, json_path, json_wins)",
            "    return None",
            "",
            "# RF-NMCP-005: native MCP surface (no helper pack). The kernel blocks on a",
            "# ZMQ PAIR reply socket; bridge.py forwards the host answer on `resume`.",
            "_POLYREPL_MCP_SOCK = None",
            "def _polyrepl_mcp_sock():",
            "    global _POLYREPL_MCP_SOCK",
            "    import os as _os, zmq as _zmq",
            "    if _POLYREPL_MCP_SOCK is not None:",
            "        return _POLYREPL_MCP_SOCK",
            "    port = _os.environ.get('PYREPL_REPLY_PORT')",
            "    if not port:",
            "        raise RuntimeError('PYREPL_REPLY_PORT is not set; native MCP host calls are unavailable')",
            "    sock = _zmq.Context.instance().socket(_zmq.PAIR)",
            "    sock.setsockopt(_zmq.LINGER, 0)",
            "    sock.RCVTIMEO = 180000",
            "    sock.connect('tcp://127.0.0.1:' + str(port))",
            "    _POLYREPL_MCP_SOCK = sock",
            "    return sock",
            "",
            "def _polyrepl_mcp_host(kind, payload):",
            "    import os as _os, binascii as _b2",
            "    if _os.environ.get('POLYREPL_MCP') == '0':",
            "        raise RuntimeError('native MCP is disabled (POLYREPL_MCP=0)')",
            "    sock = _polyrepl_mcp_sock()",
            "    frame = (kind + chr(1) + payload).encode('utf-8')",
            // bridge.py's marker parser requires THREE colon parts (<prefix>:<x>:REQ:<hex>).
            "    print('<<PYREPL:0:REQ:' + _b2.hexlify(frame).decode('ascii') + '>>', flush=True)",
            "    return sock.recv().decode('utf-8')",
            "",
            "class _PolyreplMcp:",
            "    def servers(self):",
            "        return _polyrepl_json.loads(_polyrepl_mcp_host('mcp_servers', ''))",
            "    def tools(self, server):",
            "        return _polyrepl_json.loads(_polyrepl_mcp_host('mcp_tools', _polyrepl_json.dumps({'server': server})))",
            "    def call(self, server, tool, args=None):",
            "        return _polyrepl_json.loads(_polyrepl_mcp_host('mcp_call', _polyrepl_json.dumps({'server': server, 'tool': tool, 'args': args or {}})))",
            "",
            "mcp = _PolyreplMcp()",
            // RF-NMCP-012: the helper pack `mcp` is injected as a global AFTER this
            // preamble; publish the native object where the pack can find it.
            "import builtins as _polyrepl_builtins",
            "_polyrepl_builtins._polyrepl_native_mcp = mcp",
            "",
            "",
        ].join("\n");
    }
    /**
     * RF-XLANG-03 (Python surface): merge canonical-map keys that appeared AFTER this kernel
     * booted. RF-XLANG-05: shared keys OVERWRITE local copies (the map holds the latest
     * committed value; turns are serialized). Mirrors the Lua dump
     * merge and the JS sharedRefreshSnippet; leaves runtime-only objects untouched.
     */
    sharedRefreshSnippet(jsonPath) {
        return [
            "import json as _polyrepl_sj, os as _polyrepl_so",
            `_polyrepl_sp = ${pyQ(jsonPath)}`,
            "if _polyrepl_so.path.exists(_polyrepl_sp):",
            "    try:",
            "        with open(_polyrepl_sp, 'r', encoding='utf-8') as _polyrepl_sf:",
            "            _polyrepl_sd = _polyrepl_sj.load(_polyrepl_sf)",
            "        if isinstance(_polyrepl_sd, dict):",
            "            if isinstance(_polyrepl_sd.get('data'), dict) and _polyrepl_sd.get('version') == 1:",
            "                _polyrepl_sd = _polyrepl_sd['data']",
            "            for _polyrepl_k, _polyrepl_v in _polyrepl_sd.items():",
            "                AGENT_STATE[_polyrepl_k] = _polyrepl_v",
            "    except Exception:",
            "        pass",
            "None",
        ].join("\n");
    }
    buildGlobalsChunk(opts) {
        return [
            "import sys as _sys",
            "_sys.path.insert(0, " + pyQ(opts.pythonSrcDir ?? "") + ")",
            "_sys.path.insert(0, " + pyQ(opts.helpersDir) + ")",
            "PYREPL_PROJECT_ROOT = " + pyQ(opts.projectRoot),
            "PYREPL_HELPERS_DIR = " + pyQ(opts.helpersDir),
        ].join("\n");
    }
    helpersLoadChunk(_helpersSource) {
        return [
            "try:",
            "    import framework as _framework",
            "    # RF-203: bind the attribute namespace Facade (helpers.fs.read_file works",
            "    # from the FIRST turn) — never the bare registry module (catalog/register only).",
            "    helpers = _framework.helpers",
            "    # RF-211: explicit injection of every loaded pack as a direct global",
            "    # in the kernel user namespace (ip.user_ns). Framework auto-injects at",
            "    # import time as a defensive fallback; this call guarantees the first",
            "    # cell can use fs.read_file / state.set / sh.run without `from helpers`.",
            "    try:",
            "        _framework.inject_into_namespace(globals())",
            "    except Exception:",
            "        pass",
            "except Exception:",
            "    helpers = None  # helpers unavailable — [HELPERS] section reports degradation",
        ].join("\n");
    }
    buildTurnChunk(code, nonce) {
        return buildCmdExecute(nonce, code);
    }
    buildHostCallTurnChunk(script, nonce) {
        // Python: one execute frame — a kernel-side llm_query blocks internally,
        // emits the REQ marker and waits for the bridge->kernel reply (RF-88).
        return buildCmdExecute(nonce, script);
    }
    buildHostResumeChunk(result, nonce) {
        return buildCmdResume(nonce, result);
    }
    snapshotFileName() {
        return "agent_state.py";
    }
    restoreSnippet(snapshotPath, nonce, opts) {
        const jsonExpr = opts?.jsonPath ? pyQ(opts.jsonPath) : "None";
        const winsExpr = opts?.jsonWins ? "True" : "False";
        // M3c fix (RF-86): self-contained — kernel has fresh state after restart, so
        // we inline PYREPL_RESTORE + helpers + sys.path (src/python) instead of
        // relying on the preamble.
        const srcDir = opts?.pythonSrcDir ?? "";
        return [
            "try:",
            "    import sys, json, ast as _ast, binascii as _b",
            "    import os as _os",
            "    sys.path.insert(0, " + pyQ(srcDir) + ")",
            "    import pyrepl_state as _pyrepl_state",
            "    AGENT_STATE = {}",
            "    def PYREPL_RESTORE(path, json_path=None, json_wins=False):",
            "        global AGENT_STATE",
            "        AGENT_STATE = _pyrepl_state.restore_state(path, json_path, json_wins)",
            "        return None",
            "    _ok = PYREPL_RESTORE(" + [pyQ(snapshotPath), jsonExpr, winsExpr].join(", ") + ")",
            "    import sys as _sys",
            '    sys.stdout.write("<<PYREPL:' + nonce + ':OK>>\\n")',
            "    sys.stdout.flush()",
            "except Exception as _e:",
            "    import sys as _sys",
            '    sys.stdout.write("<<PYREPL:' + nonce + ':ERR:" + _b.hexlify(str(_e).encode()).decode() + ">>\\n")',
            "    sys.stdout.flush()",
        ].join("\n");
    }
    // RF-310..RF-313 (Bulkhead): the dump side-effect and the key-reporting
    // path are isolated. Key enumeration + RET writes run UNCONDITIONALLY at
    // top level; only the dump call(s) sit inside the try. On dump failure
    // _n degrades to -1 (Lua mirror: backend-lua.ts:156 uses
    // (LUAREPL_DUMP and LUAREPL_DUMP(path)) or -1). The :OK>> terminator is
    // always reached so the host's pendingReturns accumulator is populated
    // and persistSnapshot can still derive stateKeys from the keys RET.
    dumpSnippet(snapshotPath, nonce, opts) {
        const jsonLines = opts?.jsonPath
            ? ["    PYREPL_JSON_DUMP(" + pyQ(opts.jsonPath) + ")"]
            : [];
        return [
            "_ks = sorted(str(k) for k in AGENT_STATE.keys())",
            "_n = -1",
            "try:",
            "    _n = PYREPL_DUMP(" + pyQ(snapshotPath) + ")",
            ...jsonLines,
            "except Exception:",
            "    _n = -1",
            'sys.stdout.write("<<PYREPL_RET>>" + _b.hexlify(str(len(_ks)).encode()).decode() + "\\n")',
            'sys.stdout.write("<<PYREPL_RET>>" + _b.hexlify((",".join(_ks)).encode()).decode() + "\\n")',
            'sys.stdout.write("<<PYREPL_RET>>" + _b.hexlify(str(_n).encode()).decode() + "\\n")',
            'sys.stdout.write("<<PYREPL:' + nonce + ':OK>>\\n")',
            "sys.stdout.flush()",
        ].join("\n");
    }
    catalogSnippet() {
        // RF-424/425/450: build the full [HELPERS] body — base catalog
        // PLUS [HELPERS_OPTIONAL] (Tier-2 packs with availability status)
        // PLUS [LIBHUB_POLICY] (env-driven policy). The shared session-scoped gate
        // `consumeHelpersSection` (src/repl/helpers-gate.ts, re-exported by
        // src/tools/polyrepl.ts) controls whether ANY of this is rendered (one-shot
        // per session, re-armed on session_start / /compact).
        return [
            "import sys as _sys, binascii as _b",
            "try:",
            "    import libhub",
            "except Exception:",
            "    libhub = None",
            "_cat = (helpers.catalog() if helpers is not None else '(helpers catalog unavailable)')",
            "_opt_parts = []",
            "_pol_parts = []",
            "if libhub is not None:",
            "    try:",
            "        for _entry in libhub.list_tier(2):",
            "            _s = libhub.status(_entry['name'])",
            "            if _s.get('available'):",
            "                _opt_parts.append('    ' + _entry['name'] + ': tier=2 available v' + str(_s.get('version', '?')))",
            "            else:",
            "                _opt_parts.append('    ' + _entry['name'] + ': tier=2 missing')",
            "    except Exception:",
            "        pass",
            "    try:",
            "        _pol = libhub.policy()",
            "        _pol_parts.append('    enabled=' + str(_pol.get('enabled', '?')))",
            "        _pol_parts.append('    policy=' + str(_pol.get('policy', '?')))",
            "        _pol_parts.append('    timeout=' + str(_pol.get('timeout', '?')))",
            "        _pol_parts.append('    hermetic=' + str(_pol.get('hermetic', '?')))",
            "    except Exception:",
            "        pass",
            "_blocks = [_cat]",
            "if _opt_parts:",
            "    _blocks.append('[HELPERS_OPTIONAL]\\n' + '\\n'.join(_opt_parts))",
            "if _pol_parts:",
            "    _blocks.append('[LIBHUB_POLICY]\\n' + '\\n'.join(_pol_parts))",
            "_body = '\\n\\n'.join(_blocks)",
            'sys.stdout.write("<<PYREPL_RET>>" + _b.hexlify(_body.encode()).decode() + "\\n")',
            "sys.stdout.flush()",
        ].join("\n");
    }
    envLine(info) {
        return (`lang=python py=${info.version} kernel=${info.kernel ?? "?"} jc=${info.jc ?? "?"} ` +
            `zmq=${info.zmq ?? "?"} polyrepl=${info.polyrepl}`);
    }
    /** M3b test hook (RF-86): ask the bridge to kill its kernel abruptly. */
    async killKernelForTest(session) {
        // M3c fix: eagerly mark the session as expecting a restart notice so the
        // very next execute() in TS prepends the notice to its output, instead of
        // racing the bridge's "kernel restarted" iopub notice arrival.
        if (session.pythonKernelRestarted !== undefined)
            session.pythonKernelRestarted = true;
        session.pythonCmdLine(buildCmdKillKernel());
        await new Promise((r) => setTimeout(r, 300));
    }
}

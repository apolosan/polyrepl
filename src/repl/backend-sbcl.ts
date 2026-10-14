// src/repl/backend-sbcl.ts
// RF-LP-03..20: full SBCL (Common Lisp 2.4 LTS) backend implementing InterpreterBackend.
// Plan reference: docs/LISPREPL_DEVELOPMENT_PLAN.html (Marco 2..N).
import { discoverSbcl, sbclInitPreamble } from "./backend-sbcl-discovery.js";
import type {
  BackendDiscovery,
  DiscoverOpts,
  DumpOpts,
  GlobalsInput,
  InterpreterBackend,
  PreambleOpts,
  RestoreOpts,
  SpawnCtx,
} from "./backend.js";

const SENTINEL_PREFIX = "LISPREPL";
const SNAPSHOT_FILE = "agent_state.lisp";

export class SbclBackend implements InterpreterBackend {
  readonly language = "lisp" as const;
  private probeCache: BackendDiscovery | null = null;

  async discover(opts: DiscoverOpts = {}): Promise<BackendDiscovery> {
    if (this.probeCache) return this.probeCache;
    const r = await discoverSbcl({
      paths: opts.paths ?? ["sbcl"],
      probeTimeoutMs: opts.probeTimeoutMs,
    });
    if (!r) throw new Error("SbclBackend.discover: sbcl binary not found in PATH");
    this.probeCache = {
      bin: r.path,
      version: r.version,
    };
    return this.probeCache;
  }

  spawnArgs(): string[] {
    return ["--noinform", "--disable-ldb", "--lose-on-corruption", "--non-interactive"];
  }

  preamble(opts: PreambleOpts): string {
    return sbclInitPreamble(opts.version ?? "0.0.0");
  }

  buildGlobalsChunk(_opts: GlobalsInput): string {
    return "";
  }

  helpersLoadChunk(helpersSource: string): string {
    return `(eval (read-from-string "${helpersSource.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"))`;
  }

  buildTurnChunk(code: string, nonce: string): string {
    const escaped = code.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
    return `(handler-case (let ((*result* (eval (read-from-string "${escaped}")))) (format t "<<${SENTINEL_PREFIX}:${nonce}:OK>>~A~%" (write-to-string *result*)) (error () (format t "<<${SENTINEL_PREFIX}:${nonce}:ERR>>~A~%" (write-to-string *error-output*))))`;
  }

  buildHostCallTurnChunk(script: string, nonce: string): string {
    return `(format t "<<${SENTINEL_PREFIX}:${nonce}:REQ>>~A~%" (write-to-string ${script}))`;
  }

  buildHostResumeChunk(result: string, nonce: string): string {
    return `(setf (symbol-value (intern (format nil "POLYREPL-HOST-RESULT-~A" ,${nonce}))) (read-from-string "${result}"))`;
  }

  snapshotFileName(): string {
    return SNAPSHOT_FILE;
  }

  restoreSnippet(snapshotPath: string, _nonce: string): string {
    return `(load "${snapshotPath}")`;
  }

  dumpSnippet(snapshotPath: string, _nonce: string): string {
    return `(with-open-file (s "${snapshotPath}" :direction :output :if-exists :supersede) (let ((*print-pretty* nil)) (format s "AGENT_STATE=~A~%" (alexandria:hash-table-alist *polyrepl-agent-state*))))`;
  }

  catalogSnippet(): string {
    return "(format t \"[HELPERS lisp 0.0.0]~%\")(format t \"read-file(path) - read a file~%\")(format t \"write-file(path, content) - write a file~%\")";
  }

  envLine(info: { version: string; bin: string; polyrepl: string }): string {
    return `[ENV] lang=lisp node=? rep=${info.bin} bridge.mjs polyrepl=${info.polyrepl}`;
  }
}

export const lispLanguage = "lisp" as const;

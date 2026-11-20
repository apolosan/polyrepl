// src/repl/backend-sbcl.ts
//
// RF-SEAM-02 (PLAN_ASYNC_MODE §3.3): Common Lisp / SBCL joins the
// InterpreterBackend seam on the same terms as Julia — the bridge owns the
// protocol and the AGENT_STATE file, so only the language facts are implemented
// and `ownsProtocol: true` declares why the host-injected generators are absent.
//
// `src/sbcl/bridge.lisp` `require`s `helpers.lisp` at boot, so `helpersLoadChunk`
// reports the bridge-owned load instead of pushing a second definition pass.
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BackendDiscovery, DiscoverOpts, InterpreterBackend } from "./backend.js";
import { discoverSbcl } from "./backend-sbcl-discovery.js";

/** `<root>/src/sbcl/bridge.lisp` (or `dist/sbcl/bridge.lisp` after the build). */
const BRIDGE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "..", "sbcl", "bridge.lisp");
const HELPERS_PATH = resolve(dirname(BRIDGE_PATH), "helpers.lisp");

export class SbclBackend implements InterpreterBackend {
  readonly language = "lisp" as const;
  readonly ownsProtocol = true as const;

  async discover(opts: DiscoverOpts = {}): Promise<BackendDiscovery> {
    const override = opts.overrideBin?.trim();
    const fromEnv = process.env.POLYREPL_SBCL?.trim();
    const name = override && override !== "" ? override : fromEnv && fromEnv !== "" ? fromEnv : "sbcl";
    const found = await discoverSbcl({
      paths: [name],
      ...(opts.probeTimeoutMs !== undefined ? { probeTimeoutMs: opts.probeTimeoutMs } : {}),
    });
    if (!found) {
      throw new Error(
        `sbcl interpreter not found (${name}); install SBCL or set POLYREPL_SBCL=/path/to/sbcl`,
      );
    }
    return { bin: found.path, version: found.version };
  }

  spawnArgs(): string[] {
    // Byte-identical to the argv `SbclReplSession.start()` has always used.
    return ["--noinform", "--disable-ldb", "--script", BRIDGE_PATH];
  }

  /** One physical line: `<nonce> b64:<base64 utf8>` — the SBCL bridge decodes it. */
  buildTurnChunk(code: string, nonce: string): string {
    return `${nonce} b64:${Buffer.from(code, "utf8").toString("base64")}`;
  }

  /** The bridge `require`s helpers.lisp at boot; report it, do not redefine it. */
  helpersLoadChunk(): string {
    return `;; helpers already loaded by the bridge (ownsProtocol=true)`;
  }

  /** RF-93: the canonical cross-REPL map shared with Lua/Python/Julia. */
  snapshotFileName(): string {
    return "agent_state.json";
  }

  envLine(info: { version: string; bin: string; polyrepl: string }): string {
    return `sbcl=${info.version} rep=${info.bin} polyrepl=${info.polyrepl}`;
  }

  /** Diagnostics: the bridge this backend speaks to. */
  bridgePath(): string {
    return BRIDGE_PATH;
  }

  /** Diagnostics: are the bridge and its helper library present? */
  bridgePresent(): boolean {
    return existsSync(BRIDGE_PATH) && existsSync(HELPERS_PATH);
  }
}

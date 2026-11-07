// Copies non-TS assets (Lua/Python/JS/Julia/SBCL helper libraries + bridges) into dist/.
//
// RF-SAN-03: bytecode is NEVER an asset. `dist/` is published (package.json#files), so a stray
// __pycache__/*.pyc would ship a stale, platform-specific interpreter cache to every consumer.
// The filter keeps the copy a pure source mirror.
//
// RF-WASM-01: the compiled WASM core (`assets/polyrepl_core.wasm`) is copied
// into dist/ as well. The artifact is OPTIONAL: when it is absent the
// extension uses the TypeScript implementation (RF-WASM-06).
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = /(^|[\\/])__pycache__([\\/]|$)|\.pyc$/;
const filter = (src) => !SKIP.test(src);

mkdirSync(resolve(root, "dist"), { recursive: true });
for (const pack of ["lua", "python", "js", "julia", "sbcl", "shell"]) {
  cpSync(resolve(root, "src", pack), resolve(root, "dist", pack), { recursive: true, filter });
}
const wasmAsset = resolve(root, "assets", "polyrepl_core.wasm");
if (existsSync(wasmAsset)) {
  cpSync(wasmAsset, resolve(root, "dist", "polyrepl_core.wasm"));
  console.log("assets copied: assets/polyrepl_core.wasm -> dist/polyrepl_core.wasm");
} else {
  console.log("assets: no WASM core found — the extension will use the TypeScript path (RF-WASM-06)");
}
console.log("assets copied: src/{lua,python,js,julia,sbcl,shell} -> dist/{lua,python,js,julia,sbcl,shell}");

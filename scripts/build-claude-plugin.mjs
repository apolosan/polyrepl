// Assemble the self-contained Claude Code plugin under plugin/: the compiled extension
// (dist/), its two runtime dependencies, and a minimal package.json (ESM + version).
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "plugin");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (!existsSync(join(root, "dist", "claude", "server-main.js"))) throw new Error("dist/ is missing: run `bun run build` first");

for (const p of ["dist", "node_modules"]) rmSync(join(out, p), { recursive: true, force: true });
cpSync(join(root, "dist"), join(out, "dist"), { recursive: true });
for (const dep of ["typebox", "@sinclair/typebox"]) cpSync(join(root, "node_modules", dep), join(out, "node_modules", dep), { recursive: true, dereference: true });
writeFileSync(join(out, "package.json"), JSON.stringify({ name: pkg.name, version: pkg.version, type: "module", private: true }, null, 2) + "\n");

const manifestPath = join(out, ".claude-plugin", "plugin.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (manifest.version !== pkg.version) {
  manifest.version = pkg.version;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}
console.log(`claude plugin assembled: ${out} (v${pkg.version})`);

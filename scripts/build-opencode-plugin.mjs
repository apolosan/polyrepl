// Assemble the self-contained OpenCode plugin package (docs/opencode_plugin.html P5): the compiled
// extension (dist/), its runtime dependencies, and a package.json exporting the server (`.`), TUI
// (`./tui`) and RPC (`./rpc`) parts. Usage: node scripts/build-opencode-plugin.mjs [outDir]
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(root, "plugin-opencode"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (!existsSync(join(root, "dist", "opencode", "plugin.js"))) throw new Error("dist/ is missing: run `bun run build` first");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, "dist"), join(out, "dist"), { recursive: true });
for (const dep of ["typebox", "@sinclair/typebox"]) cpSync(join(root, "node_modules", dep), join(out, "node_modules", dep), { recursive: true, dereference: true });
for (const f of ["README.md", "LICENSE"]) if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f));
writeFileSync(
  join(out, "package.json"),
  JSON.stringify(
    {
      name: `${pkg.name}-opencode`,
      version: pkg.version,
      description: "polyrepl as an OpenCode V2 plugin (server, TUI and RPC parts)",
      type: "module",
      license: pkg.license,
      exports: { ".": "./dist/opencode/plugin.js", "./tui": "./dist/opencode/tui.js", "./rpc": "./dist/opencode/rpc.js" },
      files: ["dist", "node_modules", "README.md", "LICENSE"],
    },
    null,
    2,
  ) + "\n",
);
console.log(`opencode plugin assembled: ${out} (v${pkg.version})`);

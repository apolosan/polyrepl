// Copies non-TS assets (Lua/Python/JS/Julia/SBCL helper libraries + bridges) into dist/.
import { cpSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(resolve(root, "dist"), { recursive: true });
cpSync(resolve(root, "src", "lua"), resolve(root, "dist", "lua"), { recursive: true });
cpSync(resolve(root, "src", "python"), resolve(root, "dist", "python"), { recursive: true });
cpSync(resolve(root, "src", "js"), resolve(root, "dist", "js"), { recursive: true });
cpSync(resolve(root, "src", "julia"), resolve(root, "dist", "julia"), { recursive: true });
cpSync(resolve(root, "src", "sbcl"), resolve(root, "dist", "sbcl"), { recursive: true });
cpSync(resolve(root, "src", "shell"), resolve(root, "dist", "shell"), { recursive: true });
console.log("assets copied: src/{lua,python,js,julia,sbcl,shell} -> dist/{lua,python,js,julia,sbcl,shell}");

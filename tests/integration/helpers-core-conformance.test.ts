// tests/integration/helpers-core-conformance.test.ts
// RF-HLP-CORE-01..10: BEHAVIORAL conformance of the canonical helper core
// (src/repl/helper-catalog.ts) in the six REAL interpreters. The parity battery
// (tests/unit/repl/helper-parity.test.ts) only proves that a NAME exists; this one
// proves that every catalogued helper returns what the catalog declares — value,
// error slot and return shape — so the per-backend helper card can never advertise
// a helper that misbehaves. Real spawns only; deliberately no skips and no mocks.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CATALOG_LANGUAGES, HELPER_CATALOG, nativeSymbol, returnsFor, type HelperLanguage } from "../../src/repl/helper-catalog.js";

const ROOT = resolve(import.meta.dirname, "../..");
const BASE = mkdtempSync(join(tmpdir(), "polyrepl-hlp-core-"));
const FX = join(BASE, "fx");
mkdirSync(FX);
for (const n of ["f.txt", "g.txt", "h.txt"]) writeFileSync(join(FX, n), n === "f.txt" ? "a\nb\nc\n" : "");
afterAll(() => rmSync(BASE, { recursive: true, force: true }));

type Arg = string | number | string[];
interface Case {
  id: string;
  helper: string; // canonical pack.name
  args: Arg[];
  /** Expected first value (deep-equal after normalization). */
  v?: unknown;
  vMatch?: RegExp;
  /** Expected error slot: "none" (null), "some" (non-empty string) or an exit code for sh.run. */
  err?: "none" | "some" | number;
  /** Backends where the case does not apply (different documented semantics). */
  skipIn?: HelperLanguage[];
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PWNED = join(BASE, "pwned-LANG");

const CASES: Case[] = [
  { id: "read-ok", helper: "fs.read_file", args: [join(FX, "f.txt")], v: "a\nb\nc\n", err: "none" },
  { id: "read-missing", helper: "fs.read_file", args: [join(FX, "missing.txt")], v: null, err: "some" },
  { id: "write-ok", helper: "fs.write_file", args: [join(BASE, "out-LANG", "nested", "f.txt"), "payload"], v: true },
  { id: "write-fail", helper: "fs.write_file", args: ["/proc/polyrepl-no-such/x.txt", "x"], v: false },
  { id: "ls-names", helper: "fs.ls", args: [FX], v: ["f.txt", "g.txt", "h.txt"] },
  { id: "encode", helper: "json.encode", args: [["x", "y"]], v: '["x","y"]', skipIn: ["shell"] },
  { id: "decode-ok", helper: "json.decode", args: ['{"a":[1,2]}'], v: { a: [1, 2] }, err: "none", skipIn: ["shell"] },
  { id: "decode-bad", helper: "json.decode", args: ["{bad"], v: null, err: "some" },
  { id: "pretty", helper: "json.pretty", args: ['{"a":1}'], v: { a: 1 } },
  { id: "join", helper: "path.join", args: ["a", "b", "c"], v: "a/b/c" },
  { id: "basename", helper: "path.basename", args: ["/x/y.txt"], v: "y.txt" },
  { id: "dirname", helper: "path.dirname", args: ["/x/y.txt"], v: "/x" },
  { id: "run-fail", helper: "sh.run", args: ["printf hi; exit 3"], v: "hi", err: 3 },
  { id: "run-ok", helper: "sh.run", args: ["printf ok"], v: "ok", err: 0 },
  { id: "has-yes", helper: "sh.has", args: ["sh"], v: true },
  { id: "has-no", helper: "sh.has", args: ["definitely-not-a-bin-xyz"], v: false },
  { id: "has-inject", helper: "sh.has", args: [`sh; touch ${PWNED}`], v: false },
  { id: "sha256", helper: "crypto.sha256", args: ["abc"], v: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
  { id: "uuid", helper: "crypto.random_uuid", args: [], vMatch: UUID_V4 },
];

/** One observation per case: the declared shape seen at runtime plus the two slots. */
interface Obs { kind: "tuple" | "bool" | "value" | "multi" | "bare"; v: unknown; e: unknown }

function q(s: string): string { return JSON.stringify(s); }
function lit(lang: HelperLanguage, a: Arg): string {
  if (Array.isArray(a)) {
    const items = a.map((x) => q(x)).join(lang === "sbcl" ? " " : ", ");
    return lang === "lua" ? `{${items}}` : lang === "sbcl" ? `(list ${items})` : `[${items}]`;
  }
  return typeof a === "number" ? String(a) : q(a);
}
function argsFor(c: Case, lang: HelperLanguage): Arg[] {
  return c.args.map((a) => (typeof a === "string" ? a.replace("LANG", lang) : a));
}
function call(c: Case, lang: HelperLanguage): string {
  const [pack, name] = c.helper.split(".") as [string, string];
  const sym = nativeSymbol(pack, name, lang)!;
  const args = argsFor(c, lang).map((a) => lit(lang, a));
  if (lang === "sbcl") return `(${sym}${args.length ? " " + args.join(" ") : ""})`;
  const callee = lang === "julia" ? `helpers.${pack}.${name}` : lang === "js" || lang === "python" ? `helpers.${pack}.${name}` : sym;
  return `${callee}(${args.join(", ")})`;
}

function unframe(s: string): string {
  return s.replace(/\\(\\|n|r|g)/g, (_m, ch: string) => ({ "\\": "\\", n: "\n", r: "\r", g: ">" })[ch] ?? ch);
}

function runFramed(cmd: string, args: string[], prefix: string, lines: string[]): Map<string, string> {
  const input = lines.map((l, i) => `${(0xc0de0000 + i).toString(16)} ${l}`).join("\n") + "\n";
  const r = spawnSync(cmd, args, { input, encoding: "utf8", timeout: 240_000, cwd: ROOT });
  const out = new Map<string, string>();
  for (const m of r.stdout.matchAll(new RegExp(`<<${prefix}:([0-9a-f]+):(OK|ERR):(.*)>>`, "g"))) {
    out.set(m[1]!, `${m[2]}:${unframe(m[3]!)}`);
  }
  return out;
}

function observe(lang: HelperLanguage, cases: Case[]): Map<string, Obs | string> {
  const res = new Map<string, Obs | string>();
  const put = (id: string, raw: string | undefined) => {
    if (raw === undefined) return res.set(id, "no output");
    if (!raw.startsWith("{") && !raw.startsWith("[")) return res.set(id, raw);
    try {
      const o = JSON.parse(raw) as [Obs["kind"], unknown, unknown];
      res.set(id, { kind: o[0], v: o[1] ?? null, e: o[2] ?? null });
    } catch {
      res.set(id, raw);
    }
  };
  if (lang === "js") {
    const body = cases.map((c) => `try { const r = ${call(c, lang)}; const t = Array.isArray(r) && r.length === 2 && (r[1] === null || typeof r[1] === "string" || typeof r[1] === "number");` +
      ` out.push([${q(c.id)}, JSON.stringify(t ? ["tuple", r[0], r[1]] : [typeof r === "boolean" ? "bool" : "value", r === undefined ? null : r, null])]); } catch (e) { out.push([${q(c.id)}, "THROW " + e.message]); }`).join("\n");
    const script = `const fs=require("fs"),vm=require("vm");globalThis.require=require;vm.runInThisContext(fs.readFileSync(${q(join(ROOT, "src/js/helpers/index.js"))},"utf8"));const out=[];\n${body}\nconsole.log(JSON.stringify(out));`;
    const r = spawnSync("node", ["-e", script], { encoding: "utf8", timeout: 60_000 });

    const rows = JSON.parse(r.stdout.trim().split("\n").pop() || "[]") as [string, string][];
    for (const [id, raw] of rows) put(id, raw);
  } else if (lang === "python") {
    const body = cases.map((c) => `try:\n    r = ${call(c, lang)}\n    out.append((${q(c.id)}, json.dumps(["tuple", r[0], r[1]] if isinstance(r, tuple) and len(r) == 2 else ["bool" if isinstance(r, bool) else "value", r, None])))\nexcept Exception as e:\n    out.append((${q(c.id)}, "THROW " + repr(e)))`).join("\n");
    const script = `import sys, json\nsys.path.insert(0, ${q(join(ROOT, "src/python"))})\nimport helpers\nout = []\n${body}\nprint(json.dumps(out))`;
    const r = spawnSync("python3", ["-c", script], { encoding: "utf8", timeout: 120_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    const rows = JSON.parse(r.stdout.trim().split("\n").pop() || "[]") as [string, string][];
    for (const [id, raw] of rows) put(id, raw);
  } else if (lang === "lua") {
    // table.pack keeps the ARITY: a helper that drops the (value, err) pair must show up as "bare".
    const body = cases.map((c) => `do local ok, r = pcall(function() return table.pack(${call(c, lang)}) end)\n if not ok then print(${q(c.id)} .. "\\t" .. "THROW " .. tostring(r)) else print(${q(c.id)} .. "\\t" .. json.encode({r.n >= 2 and "multi" or "bare", r[1] == nil and json.null or r[1], r[2] == nil and json.null or r[2]})) end end`).join("\n");
    const script = `LUAREPL_HELPERS_DIR = ${q(join(ROOT, "src/lua/helpers") + "/")}\ndofile(${q(join(ROOT, "src/lua/helpers.lua"))})\nif json.null == nil then json.null = setmetatable({}, {__jsontype = "null"}) end\n${body}`;
    const r = spawnSync(process.env.LUAREPL_LUA ?? "lua5.5", ["-e", script], { encoding: "utf8", timeout: 60_000 });
    for (const line of r.stdout.split("\n")) {
      const tab = line.indexOf("\t");
      if (tab > 0) put(line.slice(0, tab), line.slice(tab + 1));
    }
  } else if (lang === "julia") {
    const lines = cases.map((c) => `let r = try ${call(c, lang)} catch e; ("THROW", sprint(showerror, e)) end; r isa Tuple && length(r) == 2 && r[1] == "THROW" ? "THROW " * r[2] : helpers.json.encode(r isa Tuple && length(r) == 2 ? ["tuple", r[1], r[2]] : [r isa Bool ? "bool" : "value", r, nothing]) end`);
    const frames = runFramed(process.env.POLYREPL_JULIA ?? "julia", ["--project=" + join(ROOT, "src/julia"), "--startup-file=no", join(ROOT, "src/julia/bridge.jl")], "JULIAREPL", lines);
    cases.forEach((c, i) => {
      const f = frames.get((0xc0de0000 + i).toString(16));
      put(c.id, f?.startsWith("OK:") ? f.slice(3) : f);
    });
  } else if (lang === "sbcl") {
    const lines = cases.map((c) => `(handler-case (let ((vals (multiple-value-list ${call(c, lang)}))) (helpers.json.encode (if (cdr vals) (list "tuple" (first vals) (second vals)) (list (if (member (first vals) (list t nil)) "bool" "value") (if (eq (first vals) t) :true (if (null (first vals)) :false (first vals))) nil)))) (error (e) (format nil "THROW ~A" e)))`);
    const frames = runFramed(process.env.POLYREPL_SBCL ?? "sbcl", ["--noinform", "--disable-ldb", "--script", join(ROOT, "src/sbcl/bridge.lisp")], "LISPREPL", lines);
    cases.forEach((c, i) => {
      const f = frames.get((0xc0de0000 + i).toString(16));
      put(c.id, f?.startsWith("OK:") ? f.slice(3) : f);
    });
  }
  return res;
}

/** Shell: stdout is the value, the exit status is the error slot (sh_run: the exit code itself). */
function observeShell(cases: Case[]): Map<string, { out: string; err: string; rc: number }> {
  const res = new Map<string, { out: string; err: string; rc: number }>();
  const load = "for f in " + q(join(ROOT, "src/shell/helpers")) + "/*.sh; do . \"$f\"; done";
  for (const c of cases) {
    const [pack, name] = c.helper.split(".") as [string, string];
    const sym = nativeSymbol(pack, name, "shell")!;
    const args = argsFor(c, "shell").map((a) => "'" + String(a).replace(/'/g, "'\\''") + "'").join(" ");
    const r = spawnSync("bash", ["-c", `${load}; ${sym} ${args}`], { encoding: "utf8", timeout: 30_000, cwd: FX });
    res.set(c.id, { out: r.stdout, err: r.stderr, rc: r.status ?? -1 });
  }
  return res;
}

function normalize(c: Case, v: unknown): unknown {
  if (c.helper === "json.pretty" && typeof v === "string") return JSON.parse(v);
  if (c.helper === "fs.ls" && Array.isArray(v)) return [...v].sort();
  if (c.helper === "json.encode" && typeof v === "string") return v.replace(/\s+/g, "");
  return v;
}

const NON_SHELL = CATALOG_LANGUAGES.filter((l) => l !== "shell");
const OBS = new Map<HelperLanguage, Map<string, Obs | string>>();
function obsFor(lang: HelperLanguage): Map<string, Obs | string> {
  if (!OBS.has(lang)) OBS.set(lang, observe(lang, CASES.filter((c) => !c.skipIn?.includes(lang))));
  return OBS.get(lang)!;
}

describe("RF-HLP-CORE-01: every catalogued helper declares a return shape for every backend", () => {
  it("returnsFor answers tuple|bool|value for all 13 helpers in the five value-returning backends", () => {
    for (const h of HELPER_CATALOG) {
      for (const lang of NON_SHELL) {
        expect(["tuple", "bool", "value"], `${h.pack}.${h.name}@${lang}`).toContain(returnsFor(h.pack, h.name, lang));
      }
    }
  });
});

describe.each(NON_SHELL)("RF-HLP-CORE-02..10: canonical helpers behave as declared in %s", (lang) => {
  const cases = CASES.filter((c) => !c.skipIn?.includes(lang));
  it.each(cases.map((c) => [c.id, c] as const))("RF-HLP-CORE: %s", (_id, c) => {
    const o = obsFor(lang).get(c.id);
    expect(typeof o, `${lang} ${c.helper}: ${String(o)}`).toBe("object");
    const obs = o as Obs;
    const [pack, name] = c.helper.split(".") as [string, string];
    const declared = returnsFor(pack, name, lang);
    // RF-HLP-CORE-02: the runtime shape matches the declared shape (Lua multi-return fits any shape).
    if (obs.kind !== "multi") expect(obs.kind, `${lang} ${c.helper} shape`).toBe(declared);
    // RF-HLP-CORE-03: value slot.
    if (c.vMatch) expect(String(obs.v)).toMatch(c.vMatch);
    else if (declared === "bool" && c.v === false) expect([false, null], `${lang} ${c.helper} falsy`).toContainEqual(obs.v);
    else if (c.v !== undefined) expect(normalize(c, obs.v), `${lang} ${c.helper} value`).toEqual(c.v);
    // RF-HLP-CORE-04: error slot — success never carries an error, failure always names one.
    const success = c.v !== false && c.v !== null;
    if (c.err === "none" || (c.err === undefined && obs.kind === "multi" && success)) expect(obs.e, `${lang} ${c.helper} err`).toBeNull();
    if (c.err === "some") expect(typeof obs.e === "string" && obs.e.length > 0, `${lang} ${c.helper} err=${String(obs.e)}`).toBe(true);
    if (typeof c.err === "number") expect(obs.e, `${lang} sh.run exit code`).toBe(c.err);
  });

  it("RF-HLP-CORE-05: write_file persisted the payload on disk", () => {
    obsFor(lang);
    expect(readFileSync(join(BASE, `out-${lang}`, "nested", "f.txt"), "utf8")).toBe("payload");
  });

  it("RF-HLP-CORE-06: sh.has never executes its argument (no shell injection)", () => {
    obsFor(lang);
    expect(existsSync(PWNED.replace("LANG", lang)), `${lang} sh.has executed the injected command`).toBe(false);
  });
});

describe("RF-HLP-CORE-07: shell helpers report through stdout + exit status", () => {
  const cases = CASES.filter((c) => !c.skipIn?.includes("shell"));
  const obs = observeShell(cases);
  it.each(cases.map((c) => [c.id, c] as const))("RF-HLP-CORE-07: %s", (_id, c) => {
    const o = obs.get(c.id)!;
    if (c.helper === "sh.run") {
      expect(o.out).toBe(c.v);
      expect(o.rc).toBe(c.err);
      return;
    }
    if (c.helper === "sh.has") {
      expect(o.rc === 0).toBe(c.v);
      return;
    }
    if (c.err === "some" || c.v === false) {
      expect(o.rc, `${c.helper} must fail`).not.toBe(0);
      expect(o.err.trim().length, `${c.helper} must name the error`).toBeGreaterThan(0);
      expect(o.err, "no foreign stack trace leaks into stderr").not.toMatch(/Traceback|File "<string>"/);
      return;
    }
    expect(o.rc, o.err).toBe(0);
    if (c.v === true) return; // bool helpers report success through the exit status only
    const out = o.out.replace(/\n$/, "");
    if (c.vMatch) expect(out).toMatch(c.vMatch);
    else if (c.helper === "fs.ls") expect(out.split("\n").sort()).toEqual(c.v);
    else if (c.helper === "json.pretty") expect(JSON.parse(out)).toEqual(c.v);
    else expect(c.helper === "fs.read_file" ? o.out : out).toBe(c.v);
  });
  it("RF-HLP-CORE-07: json_decode_string decodes a JSON string literal", () => {
    const r = spawnSync("bash", ["-c", `for f in ${q(join(ROOT, "src/shell/helpers"))}/*.sh; do . "$f"; done; json_decode_string '"hi"'`], { encoding: "utf8" });
    expect(r.stdout).toBe("hi");
  });
});

/** Discovery: the card tells the model to discover with helpers.list/help/search — they must exist everywhere. */
const DISCOVERY: Record<HelperLanguage, { cmd: string; args: string[]; prefix?: string; line?: string; script?: string }> = {
  js: { cmd: "node", args: ["-e", `const fs=require("fs"),vm=require("vm");globalThis.require=require;vm.runInThisContext(fs.readFileSync(${q(join(ROOT, "src/js/helpers/index.js"))},"utf8"));console.log(JSON.stringify(helpers.list().map(h=>h.name)), helpers.help("fs.read_file"), JSON.stringify(helpers.search("sha256").map(h=>h.name)))`] },
  python: { cmd: "python3", args: ["-c", `import sys;sys.path.insert(0, ${q(join(ROOT, "src/python"))});import helpers;print(helpers.list(), helpers.help("fs.read_file"), helpers.search("sha256"))`] },
  lua: { cmd: process.env.LUAREPL_LUA ?? "lua5.5", args: ["-e", `LUAREPL_HELPERS_DIR=${q(join(ROOT, "src/lua/helpers") + "/")};dofile(${q(join(ROOT, "src/lua/helpers.lua"))});local l={} for _,h in ipairs(helpers.list()) do l[#l+1]=type(h)=="table" and h.name or h end;local s={} for _,h in ipairs(helpers.search("sha256")) do s[#s+1]=type(h)=="table" and h.name or h end;print(table.concat(l,","), helpers.help("fs.read_file"), table.concat(s,","))`] },
  julia: { cmd: process.env.POLYREPL_JULIA ?? "julia", args: ["--project=" + join(ROOT, "src/julia"), "--startup-file=no", join(ROOT, "src/julia/bridge.jl")], prefix: "JULIAREPL", line: `string(helpers.list(), " ", helpers.help("fs.read_file"), " ", helpers.search("sha256"))` },
  sbcl: { cmd: process.env.POLYREPL_SBCL ?? "sbcl", args: ["--noinform", "--disable-ldb", "--script", join(ROOT, "src/sbcl/bridge.lisp")], prefix: "LISPREPL", line: `(format nil "~A ~A ~A" (helpers.list) (helpers.help "fs.read_file") (helpers.search "sha256"))` },
  shell: { cmd: "bash", args: ["-c", `for f in ${q(join(ROOT, "src/shell/helpers"))}/*.sh; do . "$f"; done; helpers.list; helpers.help fs_read_file; helpers.search sha256`] },
};

describe.each(CATALOG_LANGUAGES)("RF-HLP-CORE-08: discovery surface exists in %s", (lang) => {
  it("helpers.list / helpers.help / helpers.search name the canonical helpers", () => {
    const d = DISCOVERY[lang];
    let text: string;
    if (d.prefix) {
      const f = runFramed(d.cmd, d.args, d.prefix, [d.line!]).get((0xc0de0000).toString(16)) ?? "no frame";
      expect(f.startsWith("OK:"), `${lang}: ${f.slice(0, 200)}`).toBe(true);
      text = f;
    } else {
      const r = spawnSync(d.cmd, d.args, { encoding: "utf8", timeout: 60_000 });
      expect(r.status, r.stderr).toBe(0);
      text = r.stdout;
    }
    const readSym = lang === "shell" ? "fs_read_file" : lang === "sbcl" ? "read-file" : "read_file";
    const shaSym = lang === "shell" ? "crypto_sha256" : "sha256";
    expect(text).toContain(readSym);
    expect(text.split(readSym).length - 1, `${lang}: help must describe the helper, not only list it`).toBeGreaterThanOrEqual(2);
    expect(text).toContain(shaSym);
  });
});

describe("RF-HLP-CORE-09: direct calls validate required parameters (no silent wrong answers)", () => {
  it("JS text.peek without n returns an error tuple naming the parameter, not an empty string", () => {
    const r = spawnSync("node", ["-e", `const fs=require("fs"),vm=require("vm");globalThis.require=require;vm.runInThisContext(fs.readFileSync(${q(join(ROOT, "src/js/helpers/index.js"))},"utf8"));console.log(JSON.stringify(helpers.text.peek("a\\nb")))`], { encoding: "utf8" });
    const out = JSON.parse(r.stdout) as unknown;
    expect(Array.isArray(out) && out[0] === null && /missing required param 'n'/.test(String(out[1])), r.stdout).toBe(true);
  });
  it("Lua text.peek without n returns (nil, error naming the parameter)", () => {
    const r = spawnSync(process.env.LUAREPL_LUA ?? "lua5.5", ["-e", `LUAREPL_HELPERS_DIR=${q(join(ROOT, "src/lua/helpers") + "/")};dofile(${q(join(ROOT, "src/lua/helpers.lua"))});print(text.peek("a\\nb"))`], { encoding: "utf8" });
    expect(r.stdout).toMatch(/^nil\tmissing required param 'n' for text\.peek/);
  });
  it("JS: a helper whose required params are all present still works positionally", () => {
    const r = spawnSync("node", ["-e", `const fs=require("fs"),vm=require("vm");globalThis.require=require;vm.runInThisContext(fs.readFileSync(${q(join(ROOT, "src/js/helpers/index.js"))},"utf8"));console.log(JSON.stringify(helpers.text.peek("a\\nb\\nc", 1)))`], { encoding: "utf8" });
    expect(JSON.parse(r.stdout)).toBe("a\n... (3 lines total)");
  });
});

describe("RF-HLP-CORE-10: text.peek (print-gating) exists wherever the card advertises it", () => {
  it.each(["js", "python", "lua"] as const)("%s text.peek returns the first n lines plus the total", (lang) => {
    const scripts: Record<string, [string, string[]]> = {
      js: ["node", ["-e", `const fs=require("fs"),vm=require("vm");globalThis.require=require;vm.runInThisContext(fs.readFileSync(${q(join(ROOT, "src/js/helpers/index.js"))},"utf8"));process.stdout.write(helpers.text.peek("l1\\nl2\\nl3", 2))`]],
      python: ["python3", ["-c", `import sys;sys.path.insert(0, ${q(join(ROOT, "src/python"))});import helpers;sys.stdout.write(helpers.text.peek("l1\\nl2\\nl3", 2))`]],
      lua: [process.env.LUAREPL_LUA ?? "lua5.5", ["-e", `LUAREPL_HELPERS_DIR=${q(join(ROOT, "src/lua/helpers") + "/")};dofile(${q(join(ROOT, "src/lua/helpers.lua"))});io.write((text.peek("l1\\nl2\\nl3", 2)))`]],
    };
    const [cmd, args] = scripts[lang]!;
    const r = spawnSync(cmd, args, { encoding: "utf8" });
    expect(r.stdout, r.stderr).toBe("l1\nl2\n... (3 lines total)");
  });
});

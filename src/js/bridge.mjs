#!/usr/bin/env node
// RF-01/RF-09 sentinel+nonce protocol — JS port, mirrors src/repl/protocol.ts.
// Uses node:vm.runInThisContext to evaluate code in global scope and capture
// the value of the last expression statement (REPL semantics).
// Top-level await is supported by wrapping in an async IIFE when needed.

import process from "node:process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as pathResolve } from "node:path";
import { createRequire } from "node:module";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** RF-799: load helpers library at bridge startup so `globalThis.helpers`
 *  (and the inner-IIFE local `helpers`) is populated before the first user
 *  turn. Reads src/js/helpers/index.js — a concatenated, self-contained IIFE
 *  that registers all packs on globalThis.helpers in dependency order
 *  (framework → fs → path → json → text → time → sh → state).
 *
 *  The file is loaded via `eval` (not `require`) because bridge.mjs is ESM
 *  and the helpers use `require()` for their own CommonJS sub-modules. We
 *  expose `globalThis.require` via `createRequire` so those sub-modules can
 *  load siblings. Failures are non-fatal (helpers stay as {}) so the bridge
 *  still boots in environments where the helpers directory is missing. */
function loadHelpers() {
  const candidates = [
    pathResolve(__dirname, "helpers", "index.js"),
    pathResolve(__dirname, "..", "js", "helpers", "index.js"),
  ];
  let source = null;
  for (const p of candidates) {
    try { source = readFileSync(p, "utf8"); if (source) break; } catch { /* try next */ }
  }
  if (!source) return;
  try {
    // Helpers expect globalThis.require to resolve node:* built-ins (RF-799).
    // bridge.mjs is ESM and `require` is not in scope at the top level, so
    // we expose createRequire on globalThis before evaling the helpers.
    globalThis.require = createRequire(import.meta.url);
    // eslint-disable-next-line no-eval
    (0, eval)(source);
  } catch (e) {
    process.stderr.write("[bridge] helpers load failed: " + (e && e.message ? e.message : String(e)) + "\n");
  }
}

const SENTINEL_OK = "OK";
const SENTINEL_ERR = "ERR";
const TURN_PREFIX = "JSREPL";

function hexEncode(s) { return Buffer.from(s, "utf8").toString("hex"); }
function hexDecode(hex) { return Buffer.from(hex, "hex").toString("utf8"); }
function randomNonce() { return Math.random().toString(16).slice(2, 10).padStart(8, "0"); }

function emit(nonce, kind, payload) {
  const line = "<<" + TURN_PREFIX + ":" + nonce + ":" + kind + ":" + hexEncode(payload) + ">>";
  process.stdout.write(line + "\n");
}

function bootHandshake() {
  const payload = JSON.stringify({
    node: process.versions.node,
    v8: process.versions.v8,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  });
  emit(randomNonce(), SENTINEL_OK, payload);
}

function captureConsole(fn) {
  const chunks = [];
  const origLog = console.log, origWarn = console.warn, origErr = console.error, origInfo = console.info;
  const proxy = () => (...args) => {
    try { chunks.push(args.map((v) => typeof v === "string" ? v : JSON.stringify(v)).join(" ")); }
    catch { chunks.push("[unserializable]"); }
  };
  console.log = proxy(); console.warn = proxy(); console.error = proxy(); console.info = proxy();
  try {
    const ret = fn();
    return { kind: "ok", ret, captured: chunks };
  } catch (e) {
    return { kind: "err", error: e, captured: chunks };
  } finally {
    console.log = origLog; console.warn = origWarn; console.error = origErr; console.info = origInfo;
  }
}

function valueToText(v) {
  if (v === undefined) return "";
  if (v === null) return "null";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
  if (typeof v === "function") return "[Function]";
  try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}

/**
 * RF-798: Find the LAST top-level statement in the user code (character-walked
 * so multi-line statements and nested brackets are honored) and inject
 * `return ` before it when it is a value expression.
 *
 * Skips injection when:
 *   - the last statement is empty / a comment
 *   - the last statement is a declaration (const/let/var/function/class)
 *   - the last statement is control flow (if/for/while/switch/throw/...)
 *   - the last statement already starts with `return`
 *
 * The character walker respects strings (single/double/backtick quotes),
 * block comments, and bracket depth so `console.log("a; b"); 7*6` correctly
 * identifies `;` at depth 0 and splits there.
 */
const BACKSLASH_CHAR = String.fromCharCode(92);
const QUOTE_D = String.fromCharCode(34);
const QUOTE_S = String.fromCharCode(39);
const BACKTICK = String.fromCharCode(96);
const LF_CHAR = String.fromCharCode(10);
const OB = String.fromCharCode(91);
const CB = String.fromCharCode(93);
const REGEX_FLAG = /[a-z]/i;
const IDENT_CHAR = /[A-Za-z0-9_$]/;
const SPACE_CHAR = /[ \t\r\n]/;
const KEYWORD_BEFORE_REGEX = /(return|typeof|instanceof|in|of|new|delete|void|case|do|else|yield|await|throw)/;

/** RF-JSL-08: classic lexer heuristic — can a `/` at src[index] open a regex? */
function regexAllowedAfter(src, index) {
  let k = index - 1;
  while (k >= 0 && SPACE_CHAR.test(src[k])) k -= 1;
  if (k < 0) return true;
  const prev = src[k];
  if (prev === String.fromCharCode(41)) return false;
  if (prev === CB) return false;
  if (IDENT_CHAR.test(prev)) {
    let m = k;
    while (m >= 0 && IDENT_CHAR.test(src[m])) m -= 1;
    return KEYWORD_BEFORE_REGEX.test(src.slice(m + 1, k + 1));
  }
  return true;
}

/** RF-JSL-08: index just past a regex literal, honoring [..] classes and escapes. */
function skipRegexLiteral(src, start) {
  let j = start + 1;
  let inClass = false;
  while (j < src.length) {
    const rc = src[j];
    if (rc === BACKSLASH_CHAR) { j += 2; continue; }
    if (rc === OB) { inClass = true; j += 1; continue; }
    if (rc === CB) { inClass = false; j += 1; continue; }
    if (rc === "/" && !inClass) { j += 1; break; }
    if (rc === LF_CHAR) break;
    j += 1;
  }
  while (j < src.length && REGEX_FLAG.test(src[j])) j += 1;
  return j;
}

/** RF-JSL-07: statements that can never carry an injected `return `. */
const NON_RETURNABLE = /^(const|let|var|function|class|if|for|while|switch|return|throw|break|continue|import|export|try|catch|finally|do|else|with|debugger|case|default)\b/;
const LABELED_STATEMENT = /^[A-Za-z_$][A-Za-z0-9_$]*\s*:/;
const SLASH = String.fromCharCode(47);
const STAR = String.fromCharCode(42);
const SEMI = String.fromCharCode(59);
const OPAREN = String.fromCharCode(40);
const CPAREN = String.fromCharCode(41);
const OBRACK = String.fromCharCode(91);
const CBRACK = String.fromCharCode(93);
const OCURLY = String.fromCharCode(123);
const CCURLY = String.fromCharCode(125);
const SLASH_SLASH = String.fromCharCode(47, 47);
const SLASH_STAR = String.fromCharCode(47, 42);
const BLOCK_TAIL = /(else|do|try|finally)$/;

/**
 * RF-JSL-07: index just past the last TOP-LEVEL statement terminator.
 *
 * A `;` at depth 0 terminates a statement, but so does a statement-block `}`
 * (function/class/if/for/while/switch/try bodies never carry a semicolon).
 * Without the brace case, `try{..}catch(e){..}` + a following expression was
 * returned as ONE chunk, so the value expression was never reached.
 */
function findLastTopLevelBoundary(code) {
  let inStr = null;
  let inLineComment = false;
  let inBlockComment = false;
  let depth = 0;
  const stack = [];
  let boundary = -1;
  for (let i = 0; i < code.length; i += 1) {
    const c = code[i];
    const next = code[i + 1];
    if (inLineComment) { if (c === LF_CHAR) inLineComment = false; continue; }
    if (inBlockComment) { if (c === STAR && next === SLASH) { inBlockComment = false; i += 1; } continue; }
    if (inStr) { if (c === BACKSLASH_CHAR) { i += 1; continue; } if (c === inStr) inStr = null; continue; }
    if (c === SLASH && next === SLASH) { inLineComment = true; continue; }
    if (c === SLASH && next === STAR) { inBlockComment = true; i += 1; continue; }
    if (c === SLASH && regexAllowedAfter(code, i)) { i = skipRegexLiteral(code, i) - 1; continue; }
    if (c === QUOTE_D || c === QUOTE_S || c === BACKTICK) { inStr = c; continue; }
    if (c === OCURLY) {
      let k = i - 1;
      while (k >= 0 && SPACE_CHAR.test(code[k])) k -= 1;
      const p = k >= 0 ? code[k] : "";
      const isBlock = p === "" || p === CPAREN || p === CCURLY || p === OCURLY || p === SEMI ||
        BLOCK_TAIL.test(code.slice(Math.max(0, k - 7), k + 1));
      stack.push(isBlock);
      depth += 1;
      continue;
    }
    if (c === CCURLY) {
      const wasBlock = stack.pop() === true;
      depth -= 1;
      if (wasBlock) boundary = i + 1;
      continue;
    }
    if (c === OPAREN || c === OBRACK) { depth += 1; continue; }
    if (c === CPAREN || c === CBRACK) { depth -= 1; continue; }
    if (c === SEMI && depth === 0) boundary = i + 1;
  }
  return boundary;
}
function injectReturnBeforeLastExpr(code) {
  if (!code || !code.length) return code;
  const boundary = findLastTopLevelBoundary(code);
  let lastStmt;
  if (boundary >= 0) {
    const before = code.slice(0, boundary).trim();
    if (/\breturn\b/.test(before.split(/[;{}()]/).pop() || "")) return code;
    lastStmt = code.slice(boundary).trim();
  } else {
    lastStmt = code.trim();
  }
  if (
    lastStmt.length === 0 ||
    lastStmt.startsWith(SLASH_SLASH) ||
    lastStmt.startsWith(SLASH_STAR) ||
    NON_RETURNABLE.test(lastStmt) ||
    LABELED_STATEMENT.test(lastStmt)
  ) {
    return code;
  }
  if (boundary >= 0) return code.slice(0, boundary) + "return " + lastStmt;
  return "return " + lastStmt;
}

/**
 * RF-798 fix: walk the code and convert any single/double-quoted string
 * literal that contains a real LF or CR into a template literal. The only
 * semantic difference is that template literals allow newlines; everything
 * else (escape sequences like `\n`, `\\`, `\"`) is preserved. We also
 * escape backticks and `${` inside the converted content so template
 * literal interpolation can't accidentally fire.
 */
function liftMultilineStrings(code) {
  let out = "";
  let i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    if (c === "\"" || c === "\'") {
      // Start of a single/double quoted string.
      const quote = c;
      let j = i + 1;
      let hasNewline = false;
      let content = "";
      while (j < n) {
        const cc = code[j];
        if (cc === "\\") {
          // Escape sequence: keep both chars verbatim.
          content += code[j] + (code[j + 1] || "");
          j += 2;
          continue;
        }
        if (cc === quote) {
          // End of string.
          j++;
          break;
        }
        if (cc === "\n" || cc === "\r") {
          hasNewline = true;
          content += cc;
          j++;
          continue;
        }
        content += cc;
        j++;
      }
      if (hasNewline) {
        // Convert to template literal: escape ` and ${, then wrap in backticks.
        const escaped = content
          .replace(/\\/g, "\\\\")   // escape backslashes first
          .replace(/`/g, "\\`")           // then escape backticks
          .replace(/\$\{/g, "\\${"); // finally escape ${ sequences
        out += "`" + escaped + "`";
      } else {
        out += code.slice(i, j);
      }
      i = j;
      continue;
    }
    if (c === "/" && code[i + 1] !== "/" && code[i + 1] !== "*" && regexAllowedAfter(code, i)) {
        const after = skipRegexLiteral(code, i);
        out += code.slice(i, after);
        i = after;
        continue;
      }
      if (c === "/" && code[i + 1] === "/") {
      // Line comment — skip to end of line.
      let j = i;
      while (j < n && code[j] !== "\n") j++;
      out += code.slice(i, j);
      i = j;
      continue;
    }
    if (c === "/" && code[i + 1] === "*") {
      // Block comment — skip to matching */.
      let j = i + 2;
      while (j < n - 1 && !(code[j] === "*" && code[j + 1] === "/")) j++;
      j = Math.min(j + 2, n);
      out += code.slice(i, j);
      i = j;
      continue;
    }
    if (c === "/" && code[i + 1] === "/") {
      // already handled
    }
    out += c;
    i++;
  }
  return out;
}

async function executeTurn(code) {
  // RF-798: ALWAYS wrap user code in an async IIFE so:
  //   - top-level `return` is legal (we are inside an async function body)
  //   - top-level `await` is legal (the function is async)
  //   - bare `AGENT_STATE` and `helpers` resolve via inner-IIFE locals that
  //     alias globalThis.AGENT_STATE / globalThis.helpers (so user code looks
  //     like Lua/Python REPL code).
  // The AsyncFunction constructor parses the body as if inside an async
  // function. We declare `AGENT_STATE` and `helpers` as parameters so they
  // are local bindings inside the user's code; passing the globalThis.* slots
  // makes them aliases of the same objects (so writes propagate).
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  let body = code;
  try {
    // RF-798: Inject `return ` so the function returns a value. AsyncFunction
    // body does NOT implicitly return the last expression value, unlike arrow
    // expression-body. We use a string/bracket-aware splitter so multi-
    // statement lines like `console.log('hi'); 7*6` get `return` injected
    // before `7*6`, not before the whole line.
    body = liftMultilineStrings(body);
    body = injectReturnBeforeLastExpr(body);
  } catch (e) {
    // Code-splitting failure is non-fatal — fall through to AsyncFunction constructor.
  }
  let fn;
  try {
    fn = new AsyncFunction("AGENT_STATE", "helpers", body);
  } catch (e) {
    return { kind: "err", error: new Error("SyntaxError: " + e.message) };
  }
  // RF-798: lazy-init global slots so user code that runs before helpers-load
  // (or before any setup turn) still sees defined objects instead of undefined.
  globalThis.AGENT_STATE = globalThis.AGENT_STATE || {};
  globalThis.helpers = globalThis.helpers || {};
  const r = captureConsole(() => fn(globalThis.AGENT_STATE, globalThis.helpers));
  if (r.kind === "err") return r;
  try {
    const value = await r.ret;
    return { kind: "ok", value, captured: r.captured };
  } catch (e) {
    return { kind: "err", error: e, captured: r.captured };
  }
}

function readLine(cb) {
  let buf = "";
  const onData = (chunk) => {
    buf += chunk.toString("utf8");
    const idx = buf.indexOf("\n");
    if (idx >= 0) {
      process.stdin.removeListener("data", onData);
      cb(buf.slice(0, idx));
    }
  };
  process.stdin.on("data", onData);
}

function parseTurnLine(line) {
  const m = /^<<JSREPL:([0-9a-f]+):OK:([0-9a-f]*)>>$/.exec(line);
  if (!m) return null;
  return { nonce: m[1], code: hexDecode(m[2] || "") };
}

async function turnLoop() {
  while (true) {
    const line = await new Promise((resolve) => readLine(resolve));
    const turn = parseTurnLine(line);
    if (!turn) {
      emit("00000000", SENTINEL_ERR, "Bridge: malformed: " + line.slice(0, 80));
      continue;
    }
    const { nonce, code } = turn;
    try {
      const r = await executeTurn(code);
      if (r.kind === "err") {
        const msg = r.error && r.error.stack ? r.error.stack : String(r.error);
        emit(nonce, SENTINEL_ERR, msg);
      } else {
        const out = r.captured.concat([valueToText(r.value)]).filter((s) => s !== "").join("\n");
        emit(nonce, SENTINEL_OK, out);
      }
    } catch (e) {
      emit(nonce, SENTINEL_ERR, "Bridge: crashed: " + (e && e.message ? e.message : String(e)));
    }
  }
}

loadHelpers();
bootHandshake();
turnLoop().catch((e) => {
  emit("00000000", SENTINEL_ERR, "Bridge fatal: " + (e && e.message ? e.message : String(e)));
  process.exit(1);
});

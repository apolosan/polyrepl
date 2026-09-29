#!/usr/bin/env node
// RF-01/RF-09 sentinel+nonce protocol — JS port, mirrors src/repl/protocol.ts.
// Uses node:vm.runInThisContext to evaluate code in global scope and capture
// the value of the last expression statement (REPL semantics).
// Top-level await is supported by wrapping in an async IIFE when needed.

import process from "node:process";
import vm from "node:vm";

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

/** Detect top-level await usage (heuristic). */
function needsAsync(code) {
  return /\bawait\b/.test(code);
}

async function executeTurn(code) {
  const isAsync = needsAsync(code);
  if (isAsync) {
    // TLA support: use AsyncFunction constructor. The constructor parses the
    // body as if inside an async function, so `await` / `for await` are
    // valid at the top of the body. Prepending `return ` makes the last
    // expression the result, and `await` ensures a Promise is returned.
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    let fn;
    try {
      // Inject "return" before the last non-empty expression in the user code.
      // AsyncFunction body does NOT implicitly return the last expression
      // value (unlike arrow expression-body), so we must be explicit.
      const codeLines = code.split(/\r?\n/);
      let lastIdx = codeLines.length - 1;
      while (lastIdx >= 0 && codeLines[lastIdx].trim() === "") lastIdx--;
      if (lastIdx >= 0) {
        const last = codeLines[lastIdx].trim();
        // Only inject `return` if the last line looks like an expression
        // (not a declaration statement, not a control-flow keyword, not a comment).
        if (
          last.length > 0 &&
          !last.startsWith("//") &&
          !last.startsWith("/*") &&
          !/^(const|let|var|function|class|if|for|while|switch|return|throw|break|continue|import|export)\b/.test(last)
        ) {
          // Preserve original indentation.
          const indentMatch = codeLines[lastIdx].match(/^(\s*)/);
          const indent = indentMatch ? indentMatch[1] : "";
          codeLines[lastIdx] = indent + "return " + last.replace(/^\s+/, "");
          // eslint-disable-next-line no-param-reassign
          code = codeLines.join("\n");
        }
      }
      // Wrap in arrow function + IIFE for TLA + value return.
      fn = new AsyncFunction("return (async () => { " + code + " })();");
    } catch (e) {
      return { kind: "err", error: new Error("SyntaxError: " + e.message) };
    }
    const r = captureConsole(() => fn());
    if (r.kind === "err") return r;
    try {
      // fn() returns Promise<value>; await it.
      const value = await r.ret;
      return { kind: "ok", value, captured: r.captured };
    } catch (e) {
      return { kind: "err", error: e, captured: r.captured };
    }
  } else {
    // Sync: use vm.runInThisContext for REPL semantics (last expression is the result).
    try {
      const r = captureConsole(() => vm.runInThisContext(code, { filename: "jsrepl-turn.js" }));
      if (r.kind === "err") return r;
      return { kind: "ok", value: r.ret, captured: r.captured };
    } catch (e) {
      return { kind: "err", error: e, captured: [] };
    }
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

bootHandshake();
turnLoop().catch((e) => {
  emit("00000000", SENTINEL_ERR, "Bridge fatal: " + (e && e.message ? e.message : String(e)));
  process.exit(1);
});

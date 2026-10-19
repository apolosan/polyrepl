// RF-01: per-turn chunk construction — user script encoded as a Lua
// string literal with escapes (\n, \", \\), guaranteeing ONE single physical
// line (required by interactive mode, which reads physical lines), executed
// through a guarded loadstring/load, with a sentinel and a RET channel for
// return values.

/**
 * Encode an arbitrary script as a Lua string literal on a single physical line.
 * Escapes backslashes, quotes, line breaks and NUL.
 */
export function quoteLuaString(s: string): string {
  return (
    '"' +
    s
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
      .replace(/\0/g, "\\0") +
    '"'
  );
}

export function buildTurnChunk(script: string, nonce: string): string {
  const encoded = quoteLuaString(script);

  // Always a single physical line.
  const chunk =
    `do local __f,__e=(LUAREPL_LOADFN or loadstring or load)(${encoded},"=luarepl_turn");` +
    `if not __f then io.write("<<LUAREPL:${nonce}:ERR:" .. LUAREPL_HEX("compile: " .. tostring(__e)) .. ">>\\n") ` +
    `else local __r={pcall(__f)};` +
    `if not __r[1] then io.write("<<LUAREPL:${nonce}:ERR:" .. LUAREPL_HEX(tostring(__r[2])) .. ">>\\n") ` +
    `else for i=2,#__r do io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(tostring(__r[i])).."\\n") end;` +
    `io.write("<<LUAREPL:${nonce}:OK>>\\n") end end end`;

  return chunk;
}

// RF-13 (M1): chunks for the host-call bridge — script runs inside a coroutine;
// a yield on the Lua side becomes a REQ sentinel; the host returns the result
// with resume.
function makeHostDispatch(nonce: string): string {
  return (
    `local function __d(__r)` +
    ` if not __r[1] then io.write("<<LUAREPL:${nonce}:ERR:"..LUAREPL_HEX(tostring(__r[2]))..">>\\n")` +
    ` elseif coroutine.status(__CO)=="dead" then for i=2,#__r do io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(tostring(__r[i])).."\\n") end io.write("<<LUAREPL:${nonce}:OK>>\\n")` +
    ` else local __p=__r[2] local __pay="\\x01"..tostring(__p or "")` +
    ` if type(__p)=="table" then __pay=tostring(__p.kind or "").."\\x01"..tostring(__p.prompt or "") end` +
    ` io.write("<<LUAREPL:${nonce}:REQ:"..LUAREPL_HEX(__pay)..">>\\n") end end`
  );
}

/** First stage: create the coroutine holding the script and run its initial resume. */
export function buildHostCallTurnChunk(script: string, nonce: string): string {
  return (
    `do ` + makeHostDispatch(nonce) +
    `;local __f,__e=(LUAREPL_LOADFN or loadstring or load)(${quoteLuaString(script)},"=luarepl_turn");` +
    `if not __f then io.write("<<LUAREPL:${nonce}:ERR:"..LUAREPL_HEX("compile: "..tostring(__e))..">>\\n")` +
    ` else __CO=coroutine.create(__f); __d({coroutine.resume(__CO)}) end end`
  );
}

/** Subsequent stages: resume with the result produced by the host. */
export function buildHostResumeChunk(result: string, nonce: string): string {
  return `do ` + makeHostDispatch(nonce) + `;__d({coroutine.resume(__CO,${quoteLuaString(result)})}) end`;
}


// ============================================================================
// JSREPL turn chunks (RF-01 port to JavaScript via bridge.mjs).
// The JS bridge reads one physical line per turn:
//   <<JSREPL:<hex_nonce>:OK:<hex_payload>>>\n
// where payload is the hex-encoded JS source. The bridge returns:
//   <<JSREPL:<hex_nonce>:OK|ERR:<hex_payload>>>\n
// ============================================================================

/** Encode an arbitrary string as a JS string literal on a single physical line.
 *  Escapes backslashes, quotes, line breaks, NUL. */
export function quoteJsString(s: string): string {
  return (
    '"' +
    s
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
      .replace(/\0/g, "\\0") +
    '"'
  );
}

/** JSREPL turn chunk: single physical line, JSREPL-prefixed.
 * RF-794: the payload MUST be hex (bridge.mjs parseTurnLine decodes `[0-9a-f]*`);
 * a JS string literal here made every session-level turn "malformed". */
export function buildJsTurnChunk(script: string, nonce: string): string {
  const encoded = Buffer.from(script, "utf8").toString("hex");
  return `<<JSREPL:${nonce}:OK:${encoded}>>`;
}

/** JSREPL host-call chunk: same shape (TLA/await pass-through is handled inside bridge.mjs). */
export function buildJsHostCallTurnChunk(script: string, nonce: string): string {
  // For now, host-call uses the same shape as buildJsTurnChunk; the bridge decides
  // whether to treat the code as async based on the presence of `await` (heuristic).
  return buildJsTurnChunk(script, nonce);
}

/** JSREPL host-resume chunk: same shape (echoes a result to a prior REQ). */
export function buildJsHostResumeChunk(result: string, nonce: string): string {
  // RF-794: same hex grammar as buildJsTurnChunk.
  return `<<JSREPL:${nonce}:OK:${Buffer.from(result, "utf8").toString("hex")}>>`;
}

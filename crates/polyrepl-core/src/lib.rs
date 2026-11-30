//! RF-WASM-01 — the pure domain core of the polyrepl extension, compiled to
//! WebAssembly.
//!
//! # Contract (the C-ABI the TypeScript shell drives)
//!
//! ```text
//! void   poly_reset();                              // reclaim the arena
//! u8*    poly_alloc(u32 len);                       // reserve input bytes
//! u8*    poly_run(u32 op, u8* in_ptr, u32 in_len);  // run an op
//! u32    poly_out_len();                            // length of the result
//! u8*    poly_out_ptr();                            // pointer to the result
//! ```
//!
//! # Why `wasm32-unknown-unknown`
//!
//! The target imports NOTHING from the host, so the module is instantiated
//! with a plain `WebAssembly.instantiate(bytes, {})` — no WASI shim, no
//! `wasmtime` dependency, no `node:wasi` flag, no native toolchain at install
//! time. The extension keeps its current "no runtime dependencies" property.
//!
//! # Rules the core obeys (RF-WASM-02)
//!
//! * Every op is a PURE function of its input bytes.
//! * No clock, no RNG, no environment, no filesystem, no network.
//! * Malformed input yields a structured error — never a trap.
//! * Output is always UTF-8 and never NUL-terminated (the length is explicit).
//!
//! # ABI rules the host must obey
//!
//! * The arena is bump-allocated and reset per call; the core never keeps a
//!   pointer across calls.
//! * After `memory.grow` the old `ArrayBuffer` is DETACHED — the host must
//!   re-create its `Uint8Array` view.

use std::cell::RefCell;

mod i18n_data;

mod chunking;
mod context;
mod narrative;
mod i18n;
mod envelope;
mod protocol;
mod action_line;
mod truncate;
mod claude_host;
mod clm;

thread_local! {
    /// Scratch arena for the input bytes of the current call.
    static ARENA: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    /// Result buffer of the last op.
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Operation identifiers. Stable across versions — the TypeScript side
/// dispatches on these numbers.
pub mod op {
    /// Flatten a pi tool schema into an object-root MCP input schema (`src/claude/host.ts::toMcpInputSchema`).
    pub const MCP_INPUT_SCHEMA: u32 = 80;
    /// Claude Code transcript JSONL -> pi messages (`src/claude/host.ts::readTranscriptText`).
    pub const TRANSCRIPT_MESSAGES: u32 = 81;
    /// Render the CLM live-context document (`src/clm/context-document.ts::renderContextDocument`).
    pub const CLM_RENDER: u32 = 82;
    /// SHA-256 digest of the visible messages (`src/clm/projection.ts::digestMessages`).
    pub const CLM_DIGEST: u32 = 83;
    /// Echo the input bytes back. ABI smoke test.
    pub const ECHO: u32 = 1;
    /// Parse a JSON object and report its member count and the sum of its
    /// integer members. Exercises the JSON codec on the hot path.
    pub const JSON_SUM: u32 = 2;
    /// Parse one REPL sentinel frame (`protocol.ts::parseSentinelLine`).
    pub const PARSE_SENTINEL: u32 = 10;
    /// Strip REPL noise from a raw stream (`protocol.ts::stripReplNoise`).
    pub const STRIP_NOISE: u32 = 11;
    /// Build the per-turn envelope (`envelope.ts::buildEnvelope`).
    pub const BUILD_ENVELOPE: u32 = 20;
    /// Slice text into fixed-size token chunks (`chunking.ts::byTokens`).
    pub const CHUNK_BY_TOKENS: u32 = 30;
    /// Truncate output from the head (pi's `truncateHead`).
    pub const TRUNCATE_HEAD: u32 = 40;
    /// Derive the mnemonic context key (context-store.ts::suggestMnemonicKey).
    pub const CONTEXT_SUGGEST_KEY: u32 = 50;
    /// Find a context entry by topic overlap (context-store.ts::findContextByTopic).
    pub const CONTEXT_FIND_BY_TOPIC: u32 = 51;
    /// Parse the context read-back output (context.ts::parseContextReadOutput).
    pub const CONTEXT_PARSE_READ_OUTPUT: u32 = 52;
    /// Build the deterministic narrative fallback body
    /// (`narrative-fallback.ts::buildReflectionFallback|buildSituationFallback`).
    pub const NARRATIVE_FALLBACK: u32 = 60;
    /// Render the `[REFLECTION]` action line (`action-line.ts::formatActionLine`).
    pub const ACTION_LINE: u32 = 70;
}

/// Error payload returned to the host for a malformed or unsupported input.
const ERROR_PREFIX: &str = "{\"error\":";

/// Reset the arena and the result buffer. Call once per host round-trip.
#[no_mangle]
pub extern "C" fn poly_reset() {
    ARENA.with(|a| a.borrow_mut().clear());
    OUT.with(|o| o.borrow_mut().clear());
}

/// Reserve `len` bytes in the arena and return a pointer to them.
/// The contents are zeroed; the host writes the payload over them.
#[no_mangle]
pub extern "C" fn poly_alloc(len: usize) -> *mut u8 {
    ARENA.with(|a| {
        let mut arena = a.borrow_mut();
        arena.resize(len, 0);
        arena.as_mut_ptr()
    })
}

/// Length in bytes of the last result.
#[no_mangle]
pub extern "C" fn poly_out_len() -> usize {
    OUT.with(|o| o.borrow().len())
}

/// Pointer to the last result. Valid until the next `poly_run`/`poly_reset`.
#[no_mangle]
pub extern "C" fn poly_out_ptr() -> *const u8 {
    OUT.with(|o| o.borrow().as_ptr())
}

/// Run `op` over the `in_len` bytes at `in_ptr` and return a pointer to the
/// result. The result length is reported by `poly_out_len`.
///
/// Every op is total: an invalid input produces an `{"error": ...}` document,
/// never a trap.
///
/// # Safety
///
/// `in_ptr` must point to `in_len` readable bytes. The host satisfies this by
/// allocating the input through `poly_alloc` (the arena is owned by this
/// module and reset only between calls) and never passing a foreign pointer.
#[no_mangle]
pub unsafe extern "C" fn poly_run(op: u32, in_ptr: *const u8, in_len: usize) -> *const u8 {
    let input: &[u8] = if in_len == 0 {
        &[]
    } else {
        // SAFETY: the caller guarantees `in_ptr`/`in_len` describe a live
        // allocation for the duration of the call (see the safety contract).
        unsafe { std::slice::from_raw_parts(in_ptr, in_len) }
    };

    let result = match op {
        op::ECHO => input.to_vec(),
        op::JSON_SUM => json_sum(input),
        op::PARSE_SENTINEL => protocol::op_parse_sentinel(input),
        op::STRIP_NOISE => protocol::op_strip_noise(input),
        op::BUILD_ENVELOPE => envelope::op_build_envelope(input),
        op::CHUNK_BY_TOKENS => chunking::op_chunk_by_tokens(input),
        op::TRUNCATE_HEAD => truncate::op_truncate_head(input),
        op::CONTEXT_SUGGEST_KEY => context::op_context_suggest_key(input),
        op::CONTEXT_FIND_BY_TOPIC => context::op_context_find_by_topic(input),
        op::CONTEXT_PARSE_READ_OUTPUT => context::op_context_parse_read_output(input),
        op::NARRATIVE_FALLBACK => narrative::build(input),
        op::ACTION_LINE => action_line::op_action_line(input),
        op::MCP_INPUT_SCHEMA => claude_host::op_mcp_input_schema(input),
        op::TRANSCRIPT_MESSAGES => claude_host::op_transcript_messages(input),
        op::CLM_RENDER => clm::op_render(input),
        op::CLM_DIGEST => clm::op_digest(input),
        other => error_document(&format!("unknown op {other}")),
    };

    OUT.with(|o| {
        *o.borrow_mut() = result;
        o.borrow().as_ptr()
    })
}

/// Build the structured error document.
pub(crate) fn error_document(message: &str) -> Vec<u8> {
    let mut out = String::from(ERROR_PREFIX);
    out.push_str(&serde_json::to_string(message).unwrap_or_else(|_| "\"unknown error\"".to_string()));
    out.push('}');
    out.into_bytes()
}

/// `op::JSON_SUM`: parse a JSON object, report its member count and the sum of
/// its integer members. Mirrors the JSON round-trip exercised on the hot path.
fn json_sum(input: &[u8]) -> Vec<u8> {
    let parsed: serde_json::Value = match serde_json::from_slice(input) {
        Ok(v) => v,
        Err(e) => return error_document(&format!("invalid json: {e}")),
    };
    let mut keys = 0i64;
    let mut sum = 0i64;
    if let Some(obj) = parsed.as_object() {
        for (_k, value) in obj {
            keys += 1;
            if let Some(n) = value.as_i64() {
                sum += n;
            }
        }
    }
    serde_json::to_vec(&serde_json::json!({ "keys": keys, "sum": sum }))
        .unwrap_or_else(|_| error_document("failed to encode result"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(op_id: u32, input: &[u8]) -> Vec<u8> {
        poly_reset();
        let ptr = poly_alloc(input.len());
        unsafe { std::slice::from_raw_parts_mut(ptr, input.len()) }.copy_from_slice(input);
        let out = unsafe { poly_run(op_id, ptr, input.len()) };
        let len = poly_out_len();
        unsafe { std::slice::from_raw_parts(out, len) }.to_vec()
    }

    #[test]
    fn echo_returns_the_input_bytes() {
        assert_eq!(run(op::ECHO, b"hello"), b"hello");
    }

    #[test]
    fn json_sum_counts_members_and_sums_integers() {
        let out = run(op::JSON_SUM, br#"{"a":1,"b":2,"c":40,"d":"text"}"#);
        let v: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(v["keys"], 4);
        assert_eq!(v["sum"], 43);
    }

    #[test]
    fn json_sum_reports_invalid_json_as_a_structured_error() {
        let out = run(op::JSON_SUM, b"{not json");
        let v: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert!(v["error"].as_str().unwrap().contains("invalid json"));
    }

    #[test]
    fn unknown_op_is_a_structured_error_not_a_trap() {
        let out = run(9999, b"");
        let v: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(v["error"], "unknown op 9999");
    }
}

//! RF-WASM-10 — the golden-vector conformance suite for the CONTEXT registry
//! core (Phase 3, module #5: `repl/context` + `repl/context-store`).
//!
//! The corpus (`tests/fixtures/wasm-core/context-corpus.json`) is captured from
//! the TypeScript implementation — the executable specification of the pure
//! core. This suite replays every case through the Rust ops.
//!
//! Comparison rules: every payload is STRUCTURED, so it is compared
//! semantically (JSON value equality) — the key ORDER is not part of the
//! contract, its content is.
//!
//! A divergence means the port and the specification disagree. It is resolved
//! against `tests/REQUIREMENTS.md` — never by editing an existing test.

use polyrepl_core::{poly_alloc, poly_out_len, poly_reset, poly_run};
use serde_json::Value;
use std::fs;

/// The ABI ids of the CONTEXT ops (the `op` module in `src/lib.rs`).
const OP_CONTEXT_SUGGEST_KEY: u32 = 50;
const OP_CONTEXT_FIND_BY_TOPIC: u32 = 51;
const OP_CONTEXT_PARSE_READ_OUTPUT: u32 = 52;

fn corpus_path() -> String {
    // CARGO_MANIFEST_DIR is the crate root: `<repo>/crates/polyrepl-core`.
    let manifest = env!("CARGO_MANIFEST_DIR");
    let mut dir = std::path::PathBuf::from(manifest);
    dir.pop(); // polyrepl-core
    dir.pop(); // crates
    dir.push("tests");
    dir.push("fixtures");
    dir.push("wasm-core");
    dir.push("context-corpus.json");
    dir.to_string_lossy().into_owned()
}

/// Run one op over `input` and return the raw result bytes.
fn run(op_id: u32, input: &[u8]) -> Vec<u8> {
    poly_reset();
    let ptr = poly_alloc(input.len());
    if !input.is_empty() {
        unsafe { std::slice::from_raw_parts_mut(ptr, input.len()) }.copy_from_slice(input);
    }
    let out = unsafe { poly_run(op_id, ptr, input.len()) };
    let len = poly_out_len();
    unsafe { std::slice::from_raw_parts(out, len) }.to_vec()
}

fn op_id(name: &str) -> u32 {
    match name {
        "CONTEXT_SUGGEST_KEY" => OP_CONTEXT_SUGGEST_KEY,
        "CONTEXT_FIND_BY_TOPIC" => OP_CONTEXT_FIND_BY_TOPIC,
        "CONTEXT_PARSE_READ_OUTPUT" => OP_CONTEXT_PARSE_READ_OUTPUT,
        other => panic!("unknown op in corpus: {other}"),
    }
}

#[test]
fn the_core_reproduces_the_context_golden_corpus() {
    let path = corpus_path();
    let raw = fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("cannot read the context corpus at {path}: {e}"));
    let corpus: Value = serde_json::from_str(&raw).expect("the corpus must be valid JSON");
    let cases = corpus["cases"].as_array().expect("the corpus must carry cases");
    assert!(!cases.is_empty(), "the context corpus must not be empty");

    let mut failures: Vec<String> = Vec::new();
    for case in cases {
        let id = case["id"].as_str().unwrap_or("<unnamed>");
        let case_op = case["op"].as_str().unwrap_or("<unknown>");
        let input = serde_json::to_vec(&case["input"]).expect("case input serializes");
        let actual = run(op_id(case_op), &input);
        let actual_value: Value = serde_json::from_slice(&actual)
            .unwrap_or_else(|e| panic!("{id}: the op returned non-JSON bytes: {e}"));
        let expected = &case["expected"];
        if &actual_value != expected {
            failures.push(format!(
                "{id}:\n  expected: {expected}\n  actual  : {actual_value}"
            ));
        }
    }
    assert!(
        failures.is_empty(),
        "the Rust core diverged from the context golden corpus:\n{}",
        failures.join("\n")
    );
}

#[test]
fn the_context_corpus_covers_every_ported_op() {
    let path = corpus_path();
    let raw = fs::read_to_string(&path).expect("corpus readable");
    let corpus: Value = serde_json::from_str(&raw).expect("corpus is JSON");
    let mut seen: Vec<&str> = corpus["cases"]
        .as_array()
        .expect("cases array")
        .iter()
        .filter_map(|c| c["op"].as_str())
        .collect();
    seen.sort();
    seen.dedup();
    for required in [
        "CONTEXT_SUGGEST_KEY",
        "CONTEXT_FIND_BY_TOPIC",
        "CONTEXT_PARSE_READ_OUTPUT",
    ] {
        assert!(seen.contains(&required), "the corpus must cover {required}");
    }
}

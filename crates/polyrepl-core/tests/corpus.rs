//! RF-WASM-01 — the golden-vector conformance suite for the WASM core.
//!
//! The corpus (`tests/fixtures/wasm-core/corpus.json`) is captured from the
//! TypeScript implementation, which is the executable specification of the
//! pure core. This suite replays every case through the Rust ops and asserts
//! the result matches.
//!
//! Comparison rules:
//!   * STRING payloads (envelope, noise) are compared BYTE-FOR-BYTE — the
//!     envelope is a wire format, so any byte difference is a regression.
//!   * STRUCTURED payloads are compared semantically (JSON value equality):
//!     the key ORDER of a JSON document is not part of the contract, its
//!     content is.
//!
//! A divergence means the port and the specification disagree. It is resolved
//! against `tests/REQUIREMENTS.md` — never by editing an existing test.

use polyrepl_core::{op, poly_alloc, poly_out_len, poly_reset, poly_run};
use serde_json::Value;
use std::fs;

fn corpus_path() -> String {
    // CARGO_MANIFEST_DIR is the crate root: `<repo>/crates/polyrepl-core`.
    let manifest = env!("CARGO_MANIFEST_DIR");
    let mut dir = std::path::PathBuf::from(manifest);
    dir.pop(); // polyrepl-core
    dir.pop(); // crates
    dir.push("tests");
    dir.push("fixtures");
    dir.push("wasm-core");
    dir.push("corpus.json");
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

/// Normalize a corpus expectation into the shape the Rust op returns.
fn normalize(case_op: &str, expected: &Value) -> Value {
    match case_op {
        "PARSE_SENTINEL" => {
            // The TS `Sentinel | null` becomes `{kind, ...}`.
            let kind = match expected {
                Value::Null => Value::Null,
                Value::Object(map) => match map.get("kind").and_then(|k| k.as_str()) {
                    Some("ok") => Value::String("ok".into()),
                    Some("err") => Value::String("err".into()),
                    Some("req") => Value::String("req".into()),
                    _ => Value::Null,
                },
                _ => Value::Null,
            };
            let mut out = serde_json::Map::new();
            out.insert("kind".into(), kind);
            if let Value::Object(map) = expected {
                for key in ["nonce", "payload", "error"] {
                    if let Some(v) = map.get(key) {
                        out.insert(key.to_string(), v.clone());
                    }
                }
            }
            Value::Object(out)
        }
        "STRIP_NOISE" => serde_json::json!({ "text": expected.as_str().unwrap_or("") }),
        "CHUNK_BY_TOKENS" => serde_json::json!({ "chunks": expected.clone() }),
        "BUILD_ENVELOPE" => serde_json::json!({ "text": expected.as_str().unwrap_or("") }),
        "TRUNCATE_HEAD" => expected.clone(),
        "NARRATIVE_FALLBACK" => serde_json::json!({ "text": expected.as_str().unwrap_or("") }),
        other => panic!("unknown op in corpus: {other}"),
    }
}

fn op_id(name: &str) -> u32 {
    match name {
        "PARSE_SENTINEL" => op::PARSE_SENTINEL,
        "STRIP_NOISE" => op::STRIP_NOISE,
        "CHUNK_BY_TOKENS" => op::CHUNK_BY_TOKENS,
        "TRUNCATE_HEAD" => op::TRUNCATE_HEAD,
        "BUILD_ENVELOPE" => op::BUILD_ENVELOPE,
        "NARRATIVE_FALLBACK" => op::NARRATIVE_FALLBACK,
        other => panic!("unknown op in corpus: {other}"),
    }
}

#[test]
fn the_core_reproduces_the_golden_corpus() {
    let path = corpus_path();
    let raw = fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("cannot read the golden corpus at {path}: {e}"));
    let corpus: Value = serde_json::from_str(&raw).expect("the corpus must be valid JSON");
    let cases = corpus["cases"].as_array().expect("the corpus must carry cases");
    assert!(!cases.is_empty(), "the golden corpus must not be empty");

    let mut failures: Vec<String> = Vec::new();
    for case in cases {
        let id = case["id"].as_str().unwrap_or("<unnamed>");
        let case_op = case["op"].as_str().unwrap_or("<unknown>");
        let input = serde_json::to_vec(&case["input"]).expect("case input serializes");
        let actual = run(op_id(case_op), &input);
        let actual_value: Value = serde_json::from_slice(&actual)
            .unwrap_or_else(|e| panic!("{id}: the op returned non-JSON bytes: {e}"));
        let expected = normalize(case_op, &case["expected"]);
        if actual_value != expected {
            failures.push(format!(
                "{id}:\n  expected: {expected}\n  actual  : {actual_value}"
            ));
        }
    }
    assert!(
        failures.is_empty(),
        "the Rust core diverged from the golden corpus:\n{}",
        failures.join("\n")
    );
}

#[test]
fn the_corpus_covers_every_ported_op() {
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
        "PARSE_SENTINEL",
        "STRIP_NOISE",
        "CHUNK_BY_TOKENS",
        "BUILD_ENVELOPE",
        "NARRATIVE_FALLBACK",
    ] {
        assert!(seen.contains(&required), "the corpus must cover {required}");
    }
}

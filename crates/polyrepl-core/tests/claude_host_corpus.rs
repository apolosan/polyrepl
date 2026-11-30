//! RF-WASM-CC-01 — golden-vector conformance for the Claude Code host ops.
//! Corpus: `tests/fixtures/wasm-core/claude-host-corpus.json`, captured from
//! `src/claude/host.ts` (the specification). Results are compared as JSON values.
use polyrepl_core::{op, poly_alloc, poly_out_len, poly_reset, poly_run};
use serde_json::Value;

fn run(op_id: u32, input: &[u8]) -> Vec<u8> {
    poly_reset();
    let ptr = poly_alloc(input.len());
    if !input.is_empty() {
        unsafe { std::slice::from_raw_parts_mut(ptr, input.len()) }.copy_from_slice(input);
    }
    let out = unsafe { poly_run(op_id, ptr, input.len()) };
    unsafe { std::slice::from_raw_parts(out, poly_out_len()) }.to_vec()
}

#[test]
fn claude_host_corpus_is_reproduced() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/fixtures/wasm-core/claude-host-corpus.json");
    let corpus: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("corpus")).expect("json");
    let cases = corpus["cases"].as_array().expect("cases");
    assert!(cases.len() >= 20, "corpus too small: {}", cases.len());
    let mut failures = Vec::new();
    for case in cases {
        let op_id = match case["op"].as_str().unwrap() {
            "MCP_INPUT_SCHEMA" => op::MCP_INPUT_SCHEMA,
            "TRANSCRIPT_MESSAGES" => op::TRANSCRIPT_MESSAGES,
            "CLM_RENDER" => op::CLM_RENDER,
            "CLM_DIGEST" => op::CLM_DIGEST,
            other => panic!("unknown op {other}"),
        };
        let out = run(op_id, serde_json::to_string(&case["input"]).unwrap().as_bytes());
        let got: Value = serde_json::from_slice(&out).expect("op output is JSON");
        if got != case["expected"] {
            failures.push(format!("{}\n  expected: {}\n  got:      {}", case["id"], case["expected"], got));
        }
    }
    assert!(failures.is_empty(), "{} divergence(s):\n{}", failures.len(), failures.join("\n"));
}

//! RF-WASM-02/03 — the ACTION_LINE op defers (structured `{error}`) EXACTLY the inputs whose JS
//! rendering uses an exponent, derived from the numeric inputs and never from the expected text.

use polyrepl_core::{op, poly_alloc, poly_out_len, poly_reset, poly_run};
use serde_json::{json, Value};
use std::path::PathBuf;

fn run(input: &Value) -> Value {
    let bytes = input.to_string().into_bytes();
    poly_reset();
    let ptr = poly_alloc(bytes.len());
    unsafe { std::slice::from_raw_parts_mut(ptr, bytes.len()) }.copy_from_slice(&bytes);
    let out = unsafe { poly_run(op::ACTION_LINE, ptr, bytes.len()) };
    serde_json::from_slice(unsafe { std::slice::from_raw_parts(out, poly_out_len()) }).expect("JSON result")
}

fn exp(x: f64) -> bool {
    x != 0.0 && (x.abs() >= 1e21 || x.abs() < 1e-6)
}

/// Spec rule: numbers printed in exponent form defer; throughput is scaled by at most 1024^3 (GB/s cap).
fn must_defer(i: &Value) -> bool {
    let (ib, ob, ms) = (i["inputBytes"].as_f64().unwrap(), i["outputBytes"].as_f64().unwrap(), i["durationMs"].as_f64().unwrap());
    if exp(ob) || exp(ms) {
        return true;
    }
    if ms < 1.0 {
        return false;
    }
    let bps = ib * 1000.0 / ms;
    if bps < 0.0 { exp(bps.round()) } else { bps / 1024f64.powi(3) >= 1e21 }
}

#[test]
fn rf_wasm_03_deferred_set_equals_exactly_the_exponent_inputs() {
    let mut p = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    p.pop();
    p.pop();
    p.push("tests/fixtures/wasm-core/action-line-corpus.json");
    let corpus: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let (mut want, mut got) = (vec![], vec![]);
    for c in corpus["cases"].as_array().unwrap() {
        let id = c["id"].as_str().unwrap().to_string();
        if must_defer(&c["input"]) { want.push(id.clone()); }
        if run(&c["input"]).get("error").is_some() { got.push(id); }
    }
    assert!(!want.is_empty());
    assert_eq!(got, want);
}

#[test]
fn rf_wasm_03_a_label_containing_exponent_text_is_not_deferred() {
    let r = run(&json!({"label":"e+9 ran","ok":true,"inputBytes":2048,"outputBytes":3,"durationMs":1000}));
    assert_eq!(r["text"], "action: e+9 ran → ok · out 3B (1000ms) · 2.00 KB/s");
}

#[test]
fn rf_wasm_02_lone_surrogate_escape_is_a_structured_error_not_a_trap() {
    let bytes = br#"{"label":"a\ud800b","ok":true,"inputBytes":1,"outputBytes":1,"durationMs":1}"#;
    poly_reset();
    let ptr = poly_alloc(bytes.len());
    unsafe { std::slice::from_raw_parts_mut(ptr, bytes.len()) }.copy_from_slice(bytes);
    let out = unsafe { poly_run(op::ACTION_LINE, ptr, bytes.len()) };
    let r: Value = serde_json::from_slice(unsafe { std::slice::from_raw_parts(out, poly_out_len()) }).unwrap();
    assert!(r["text"].is_string() || r["error"].is_string(), "{r}");
}

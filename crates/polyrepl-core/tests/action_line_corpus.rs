//! RF-ACTION-TPUT-01..04 / RF-WASM-03 — replay of the ACTION_LINE golden vectors
//! (`tests/fixtures/wasm-core/action-line-corpus.json`, captured from `src/repl/action-line.ts`).
//!
//! A number JavaScript prints in exponent form (|x| >= 1e21 or 0 < |x| < 1e-6) is out of the
//! core's scope: the op must answer `{"error": ...}` so the host falls back to the TypeScript spec.
//! Every other case must match the spec byte for byte.

use polyrepl_core::{op, poly_alloc, poly_out_len, poly_reset, poly_run};
use serde_json::Value;
use std::path::PathBuf;

fn run(input: &[u8]) -> Value {
    poly_reset();
    let ptr = poly_alloc(input.len());
    unsafe { std::slice::from_raw_parts_mut(ptr, input.len()) }.copy_from_slice(input);
    let out = unsafe { poly_run(op::ACTION_LINE, ptr, input.len()) };
    let bytes = unsafe { std::slice::from_raw_parts(out, poly_out_len()) }.to_vec();
    serde_json::from_slice(&bytes).expect("op result is JSON")
}

fn corpus() -> Vec<Value> {
    let mut p = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    p.pop();
    p.pop();
    p.push("tests/fixtures/wasm-core/action-line-corpus.json");
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    v["cases"].as_array().unwrap().clone()
}

fn js_prints_exponent(x: f64) -> bool {
    x != 0.0 && (x.abs() >= 1e21 || x.abs() < 1e-6)
}

#[test]
fn replays_every_golden_case_byte_for_byte_or_defers_exponent_numbers() {
    let cases = corpus();
    assert!(cases.len() > 1000, "corpus too small: {}", cases.len());
    let (mut exact, mut deferred) = (0, 0);
    for c in &cases {
        let input = &c["input"];
        let got = run(input.to_string().as_bytes());
        let must_defer = js_prints_exponent(input["durationMs"].as_f64().unwrap())
            || js_prints_exponent(input["outputBytes"].as_f64().unwrap())
            || c["expected"].as_str().unwrap().contains("e+"); // throughput printed with an exponent
        if let Some(text) = got.get("text") {
            assert!(!must_defer, "{}: exponent number must defer", c["id"]);
            assert_eq!(text, &c["expected"], "{} input {}", c["id"], input);
            exact += 1;
        } else {
            assert!(must_defer, "{}: unexpected error {} for {}", c["id"], got, input);
            assert!(got["error"].is_string());
            deferred += 1;
        }
    }
    assert!(exact > 1000 && deferred > 0, "exact={exact} deferred={deferred}");
}

#[test]
fn malformed_input_is_a_structured_error_not_a_trap() {
    for bad in [&b""[..], b"{", b"[]", br#"{"label":1}"#, br#"{"label":"a","ok":true,"inputBytes":null,"outputBytes":1,"durationMs":1}"#] {
        assert!(run(bad)["error"].is_string(), "{}", String::from_utf8_lossy(bad));
    }
}

#[test]
fn unit_boundary_rounding_never_prints_1024_of_a_unit() {
    let line = |bps: f64| run(format!(r#"{{"label":"t","ok":true,"inputBytes":{bps},"outputBytes":1,"durationMs":1000}}"#).as_bytes())["text"].as_str().unwrap().to_string();
    assert!(line(1023.5).ends_with("· 1.00 KB/s"), "{}", line(1023.5));
    assert!(line(1048575.996).ends_with("· 1.00 MB/s"));
    assert!(line(1024.125).ends_with("· 1.00 KB/s"));
}

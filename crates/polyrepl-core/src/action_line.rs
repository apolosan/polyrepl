//! RF-ACTION-TPUT-01..04 — the `[REFLECTION]` action line, ported from
//! `src/repl/action-line.ts` (the executable specification).
//!
//! Numbers JavaScript prints in exponent form (|x| >= 1e21 or 0 < |x| < 1e-6) are NOT
//! reproduced: the op answers `{"error": ...}` and the host falls back to the specification.

use serde_json::{json, Value};

const UNITS: [&str; 4] = ["B/s", "KB/s", "MB/s", "GB/s"];
const EXP_LIMIT: f64 = 1e21;

/// `Math.round`: ties go toward +infinity.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// `String(x)` for the plain-decimal range of a finite number; `None` when JS would use an exponent.
fn js_num(x: f64) -> Option<String> {
    if x == 0.0 {
        return Some("0".into());
    }
    let a = x.abs();
    (EXP_LIMIT > a && a >= 1e-6).then(|| format!("{x}"))
}

/// `x.toFixed(2)` for 0 <= x < 1e21: exact ties round UP (Rust's `{:.2}` rounds them to even).
/// `None` when the digits do not fit a u128 (callers defer to the specification).
fn to_fixed2(x: f64) -> Option<String> {
    let long = format!("{x:.60}");
    let (int, frac) = long.split_once('.').unwrap_or((&long, ""));
    if frac.as_bytes().get(2) == Some(&b'5') && frac[3..].bytes().all(|b| b == b'0') {
        let n: u128 = format!("{int}{}", &frac[..2]).parse::<u128>().ok()?.checked_add(1)?;
        return Some(format!("{}.{:02}", n / 100, n % 100));
    }
    Some(format!("{x:.2}"))
}

/// RF-ACTION-TPUT-02: adaptive unit, 1 KB = 1024 B; B/s whole, others 2 decimals; GB/s is the cap.
fn format_throughput(bytes_per_sec: f64) -> Option<String> {
    let (mut i, mut v) = (0usize, bytes_per_sec);
    while i < UNITS.len() - 1 {
        let k = if i == 0 { 1.0 } else { 100.0 };
        if js_round(v * k) / k < 1024.0 {
            break;
        }
        v /= 1024.0;
        i += 1;
    }
    if v.abs() >= EXP_LIMIT || !v.is_finite() {
        return None;
    }
    let num = if i == 0 { js_num(js_round(v))? } else { to_fixed2(v)? };
    Some(format!("{num} {}", UNITS[i]))
}

pub fn op_action_line(input: &[u8]) -> Vec<u8> {
    match build(input) {
        Ok(text) => serde_json::to_vec(&json!({ "text": text })).unwrap_or_else(|_| crate::error_document("action_line: failed to encode result")),
        Err(e) => crate::error_document(&format!("action_line: {e}")),
    }
}

fn build(input: &[u8]) -> Result<String, String> {
    let v: Value = serde_json::from_slice(input).map_err(|e| format!("invalid json: {e}"))?;
    let label = v["label"].as_str().ok_or("label must be a string")?;
    let ok = v["ok"].as_bool().ok_or("ok must be a boolean")?;
    let num = |k: &str| v[k].as_f64().filter(|n| n.is_finite()).ok_or(format!("{k} must be a finite number"));
    let (input_bytes, output_bytes, ms) = (num("inputBytes")?, num("outputBytes")?, num("durationMs")?);
    let out = js_num(output_bytes).ok_or("outputBytes in exponent form")?;
    let ms_s = js_num(ms).ok_or("durationMs in exponent form")?;
    let head = format!("action: {label} → {} · out {out}B ({ms_s}ms)", if ok { "ok" } else { "error" });
    if ms >= 1.0 {
        let t = format_throughput(input_bytes * 1000.0 / ms).ok_or("throughput in exponent form")?;
        return Ok(format!("{head} · {t}"));
    }
    Ok(head)
}

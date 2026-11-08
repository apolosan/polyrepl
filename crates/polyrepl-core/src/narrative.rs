//! RF-NARR-RES-06 — deterministic narrative fallback (mirror of
//! `src/repl/narrative-fallback.ts`).
//!
//! Pure: no clock, no RNG, no environment. Bounded by FALLBACK_TEXT_CAP CHARS
//! (characters, not bytes — the TypeScript spec is the oracle).
use serde_json::Value;

pub const FALLBACK_TEXT_CAP: usize = 1200;

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn num(v: &Value, key: &str) -> i64 {
    v.get(key).and_then(trunc_i64).unwrap_or(0)
}

/// Matches JavaScript `String.prototype.trim()` exactly (RF-NARR-RES-06,
/// ADR-0025 §2: the TypeScript spec is the executable specification). JS trims
/// White_Space PLUS ZWNBSP/BOM (U+FEFF); Rust `str::trim()` only trims
/// White_Space, so a U+FEFF would survive the port and diverge the body
/// byte-for-byte. One helper serves both trim sites (env + context).
fn trim_like_js(s: &str) -> &str {
    let is_js_whitespace = |c: char| c.is_whitespace() || c == '\u{FEFF}';
    let head = s
        .char_indices()
        .find(|(_, c)| !is_js_whitespace(*c))
        .map(|(i, _)| i)
        .unwrap_or(s.len());
    if head == s.len() {
        return "";
    }
    let tail = s
        .char_indices()
        .rev()
        .find(|(_, c)| !is_js_whitespace(*c))
        .map(|(i, c)| i + c.len_utf8())
        .unwrap_or(0);
    &s[head..tail]
}

fn cap_chars(s: String) -> String {
    if s.chars().count() <= FALLBACK_TEXT_CAP {
        s
    } else {
        s.chars().take(FALLBACK_TEXT_CAP).collect()
    }
}

/// Build the fallback body for `kind` ("reflection" | "situation").
pub fn build(input: &[u8]) -> Vec<u8> {
    let v: Value = match serde_json::from_slice(input) {
        Ok(v) => v,
        Err(e) => return format!("{{\"error\":\"invalid json: {}\"}}", e).into_bytes(),
    };
    let kind = text(&v, "kind");
    let body = match kind.as_str() {
        "reflection" => {
            let lines = [
                text(&v, "actionLine"),
                format!("- status: {}", text(&v, "status")),
                format!("- duration_ms: {}", num(&v, "durationMs")),
                format!("- input_bytes: {}", num(&v, "bytes")),
                format!("- output_bytes: {}", num(&v, "outputBytes")),
                format!("- state_diff: {}", text(&v, "stateDiff")),
                format!("- language: {}", text(&v, "language")),
                "- analysis: deterministic (no sub-LLM output)".to_string(),
                format!("- reason: {}", text(&v, "reason")),
            ];
            lines.join("\n")
        }
        "situation" => {
            let mut lines = vec![
                text(&v, "reason"),
                format!("- language: {}", text(&v, "language")),
            ];
            if let Some(turn) = v.get("turn").and_then(trunc_i64) {
                lines.push(format!("- turn: {}", turn));
            }
            let env = text(&v, "envBody");
            if !trim_like_js(&env).is_empty() {
                lines.push(format!("- env: {}", trim_like_js(&env)));
            }
            let ctx = text(&v, "contextGeneral");
            if !trim_like_js(&ctx).is_empty() {
                lines.push(format!("- context: {}", trim_like_js(&ctx)));
            }
            lines.push("- interpretation: deterministic (no sub-LLM output)".to_string());
            lines.join("\n")
        }
        other => return format!("{{\"error\":\"unknown kind: {}\"}}", other).into_bytes(),
    };
    serde_json::to_vec(&serde_json::json!({ "text": cap_chars(body) })).unwrap_or_default()
}

/// Read a numeric field as a truncated integer. Matches JavaScript
/// `Math.trunc` on the JSON number (RF-NARR-RES-06: TypeScript is the
/// executable specification — a fractional value truncates toward zero, it is
/// never rejected into `0` and never dropped).
fn trunc_i64(value: &Value) -> Option<i64> {
    match value {
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                Some(i)
            } else {
                // Fractional (or integral-float) JSON numbers: `Math.trunc`.
                n.as_f64().map(|f| f.trunc() as i64)
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_of(input: &str) -> String {
        let out = build(input.as_bytes());
        let v: Value = serde_json::from_slice(&out).expect("structured result");
        v["text"].as_str().expect("text payload").to_string()
    }

    /// RF-NARR-RES-06: fractional numeric fields TRUNCATE like TypeScript
    /// `Math.trunc` — never rejected into 0, never dropped from the body.
    /// RF-NARR-RES-06: the trim contract matches JS `String.prototype.trim()` —
    /// U+FEFF (ZWNBSP/BOM) is stripped like White_Space, on BOTH fields, at both
    /// the presence check and the emission (an env of only BOM padding emits no
    /// `- env:` line, exactly as the TypeScript spec does).
    #[test]
    fn rf_narr_res_06_trim_matches_the_js_trim_set() {
        // BOM-only env: JS `"".trim()` equivalent — no `- env:` line at all.
        let bom_only = text_of(
            r#"{"kind":"situation","reason":"r","language":"js","envBody":"\uFEFF"}"#,
        );
        assert!(!bom_only.contains("- env:"), "{bom_only}");
        // A real U+FEFF in both fields is stripped; inner content survives.
        let trimmed = text_of(
            r#"{"kind":"situation","reason":"r","language":"js","envBody":"\uFEFF facts \uFEFF","contextGeneral":"\uFEFFctx\t"}"#,
        );
        assert!(trimmed.contains("- env: facts"), "{trimmed}");
        assert!(trimmed.contains("- context: ctx"), "{trimmed}");
        // Rust `str::trim` keeps U+FEFF — the pre-fix divergence is pinned shut.
        assert!(!trimmed.contains('\u{FEFF}'), "{trimmed}");
    }

    #[test]
    fn rf_narr_res_06_fractional_numeric_fields_truncate_like_typescript() {
        let reflection = text_of(
            r#"{"kind":"reflection","reason":"r","status":"error","durationMs":1234.9,"bytes":42.5,"outputBytes":7.9,"stateDiff":"none","actionLine":"a","language":"js"}"#,
        );
        assert!(reflection.contains("- duration_ms: 1234"), "{reflection}");
        assert!(reflection.contains("- input_bytes: 42"), "{reflection}");
        assert!(reflection.contains("- output_bytes: 7"), "{reflection}");
        assert!(!reflection.contains("duration_ms: 0"), "{reflection}");

        let situation = text_of(
            r#"{"kind":"situation","reason":"r","language":"python","turn":3.9,"envBody":"env"}"#,
        );
        assert!(situation.contains("- turn: 3"), "{situation}");
    }
}

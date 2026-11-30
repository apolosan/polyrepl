//! CLM document rendering + digest (`src/clm/context-document.ts::renderContextDocument`,
//! `src/clm/projection.ts::digestMessages` are the executable specification).
//! Byte parity with JavaScript: `String(x)`, `JSON.stringify` (key order preserved, JS number
//! formatting) and regex replacement per UTF-16 code unit.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// JavaScript `Number.prototype.toString()` for a finite or non-finite f64.
pub fn js_number(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if x == 0.0 {
        return "0".into();
    }
    let neg = x < 0.0;
    // Shortest round-trip digits and exponent, e.g. "1.5e-7".
    let sci = format!("{:e}", x.abs());
    let (mant, exp) = sci.split_once('e').unwrap();
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp.parse::<i32>().unwrap() + 1;
    let body = if k <= n && n <= 21 {
        format!("{}{}", digits, "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{}", "0".repeat((-n) as usize), digits)
    } else {
        let e = n - 1;
        let sign = if e >= 0 { "+" } else { "-" };
        if k == 1 { format!("{}e{}{}", digits, sign, e.abs()) } else { format!("{}.{}e{}{}", &digits[..1], &digits[1..], sign, e.abs()) }
    };
    if neg { format!("-{body}") } else { body }
}

fn js_number_value(n: &serde_json::Number) -> String {
    if let Some(i) = n.as_i64() {
        return i.to_string();
    }
    if let Some(u) = n.as_u64() {
        return u.to_string();
    }
    js_number(n.as_f64().unwrap_or(f64::NAN))
}

/// `JSON.stringify` of a JSON value that came from JavaScript.
pub fn js_stringify(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => {
            let s = js_number_value(n);
            if s == "NaN" || s.ends_with("Infinity") { "null".into() } else { s }
        }
        Value::String(_) => serde_json::to_string(v).unwrap_or_default(),
        Value::Array(a) => format!("[{}]", a.iter().map(js_stringify).collect::<Vec<_>>().join(",")),
        Value::Object(o) => format!(
            "{{{}}}",
            o.iter().map(|(k, x)| format!("{}:{}", serde_json::to_string(k).unwrap_or_default(), js_stringify(x))).collect::<Vec<_>>().join(",")
        ),
    }
}

/// JavaScript `String(x)` (`undefined` for a missing value).
fn js_string(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => js_number_value(n),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Null) => "null".into(),
        Some(Value::Array(a)) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// `s.replace(/[^<allowed>]/g, '-')` evaluated per UTF-16 code unit (no `u` flag).
fn replace_disallowed(s: &str, allowed: fn(char) -> bool) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if allowed(c) {
            out.push(c);
        } else {
            for _ in 0..c.len_utf16() {
                out.push('-');
            }
        }
    }
    out
}

fn id_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}
fn role_char(c: char) -> bool {
    id_char(c) || c == '.' || c == ':'
}
/// ASCII-only results after replacement, so byte slicing equals UTF-16 slicing.
fn prefix(s: &str, n: usize) -> &str {
    &s[..s.len().min(n)]
}

/// `msg.content ?? ''`: missing or null content becomes the empty string.
fn content_or_empty(m: &Value) -> Value {
    match m.get("content") {
        None | Some(Value::Null) => Value::String(String::new()),
        Some(c) => c.clone(),
    }
}

pub fn render(messages: &[Value], revision: &Value, seed: &str) -> Value {
    let len = messages.len();
    let mut blocks = Vec::with_capacity(len);
    let mut body_parts = Vec::with_capacity(len);
    for (index, msg) in messages.iter().enumerate() {
        let role_raw = js_string(msg.get("role"));
        let id = match msg.get("__clmBlockId").and_then(Value::as_str) {
            Some(explicit) if !explicit.is_empty() && explicit.chars().all(id_char) => explicit.to_string(),
            _ => {
                let r = replace_disallowed(&role_raw, id_char);
                let r = prefix(&r, 12);
                format!("b-{}-{}", index, if r.is_empty() { "message" } else { r })
            }
        };
        let token = replace_disallowed(&role_raw, role_char);
        let token = if token.is_empty() { "message".to_string() } else { token };
        let role = if token.starts_with(|c: char| c.is_ascii_alphabetic()) { token } else { format!("role-{token}") };
        let protected = index == 0 || index + 1 == len;
        let body = match msg.get("content") {
            Some(Value::String(s)) => s.clone(),
            _ => js_stringify(&content_or_empty(msg)),
        };
        body_parts.push(format!(
            "[[CTX_TURN i={index} id={id} role={role} protected={protected}]]\n{}\n[[/CTX_TURN]]",
            body.replace("[[", "\\[[")
        ));
        let header = format!("[{index}] {role} ({id}{})", if protected { ", protected" } else { "" });
        blocks.push(json!({ "index": index, "id": id, "role": role, "protected": protected, "header": header, "body": body }));
    }
    let safe = replace_disallowed(seed, role_char);
    let safe = prefix(&safe, 200);
    let safe = if safe.is_empty() { "session" } else { safe };
    let rev = js_string(Some(revision));
    let doc_id = format!("doc:{safe}:{rev}");
    let text = format!("[[LIVE_CONTEXT v=1 r={rev} doc={doc_id}]]\n{}\n[[/LIVE_CONTEXT]]", body_parts.join("\n\n"));
    json!({ "text": text, "blocks": blocks })
}

pub fn digest(messages: &[Value]) -> String {
    let canon = messages
        .iter()
        .filter(|m| !(m.get("role").and_then(Value::as_str) == Some("bashExecution") && m.get("excludeFromContext") == Some(&Value::Bool(true))))
        .map(|m| format!("{}:{}", js_string(m.get("role")), js_stringify(&content_or_empty(m))))
        .collect::<Vec<_>>()
        .join("\n");
    Sha256::digest(canon.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn op_render(input: &[u8]) -> Vec<u8> {
    match serde_json::from_slice::<Value>(input) {
        Ok(v) => {
            let empty = Vec::new();
            let messages = v.get("messages").and_then(Value::as_array).unwrap_or(&empty);
            let revision = v.get("revision").cloned().unwrap_or(json!(0));
            let seed = v.get("documentSeed").and_then(Value::as_str).unwrap_or("");
            serde_json::to_vec(&render(messages, &revision, seed)).unwrap_or_default()
        }
        Err(e) => crate::error_document(&format!("invalid json: {e}")),
    }
}

pub fn op_digest(input: &[u8]) -> Vec<u8> {
    match serde_json::from_slice::<Value>(input) {
        Ok(v) => {
            let empty = Vec::new();
            let messages = v.get("messages").and_then(Value::as_array).unwrap_or(&empty);
            serde_json::to_vec(&json!({ "digest": digest(messages) })).unwrap_or_default()
        }
        Err(e) => crate::error_document(&format!("invalid json: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_number_matches_ecmascript_number_to_string() {
        for (x, s) in [(1.0, "1"), (1.5, "1.5"), (0.1, "0.1"), (1e21, "1e+21"), (1e20, "100000000000000000000"), (1.5e-7, "1.5e-7"), (0.000001, "0.000001"), (-0.0, "0"), (-2.5, "-2.5"), (123456789.125, "123456789.125")] {
            assert_eq!(js_number(x), s, "{x}");
        }
    }

    #[test]
    fn stringify_preserves_key_order_and_js_numbers() {
        let v: Value = serde_json::from_str(r#"{"b":1,"a":[2.0,1.5e-7,null,true],"s":"q\"\n"}"#).unwrap();
        assert_eq!(js_stringify(&v), r#"{"b":1,"a":[2,1.5e-7,null,true],"s":"q\"\n"}"#);
    }

    #[test]
    fn replacement_counts_utf16_code_units() {
        assert_eq!(replace_disallowed("a🚀é", role_char), "a---");
    }
}

//! Claude Code host pure functions (`src/claude/host.ts` is the executable specification).
//!
//! * `op_mcp_input_schema`  — `toMcpInputSchema`: object-root MCP schema from a pi schema.
//! * `op_transcript_messages` — `readTranscriptText`: Claude Code JSONL -> pi messages.
use serde_json::{json, Map, Value};

/// Flatten a discriminated union (`anyOf`/`oneOf` of objects) into one object schema.
pub fn mcp_input_schema(schema: &Value) -> Value {
    let s = if schema.is_null() { json!({ "type": "object", "properties": {} }) } else { schema.clone() };
    let variants = s.get("anyOf").or_else(|| s.get("oneOf")).and_then(Value::as_array);
    let is_object = s.get("type").and_then(Value::as_str) == Some("object");
    match variants {
        Some(vs) if !is_object && !vs.is_empty() => {
            let mut properties = Map::new();
            for v in vs {
                if let Some(props) = v.get("properties").and_then(Value::as_object) {
                    for (key, prop) in props {
                        if let Some(c) = prop.get("const") {
                            let mut values: Vec<Value> = properties
                                .get(key)
                                .and_then(|p| p.get("enum"))
                                .and_then(Value::as_array)
                                .cloned()
                                .unwrap_or_default();
                            if !values.contains(c) {
                                values.push(c.clone());
                            }
                            let ty = prop.get("type").cloned().unwrap_or(json!("string"));
                            properties.insert(key.clone(), json!({ "type": ty, "enum": values }));
                        } else if !properties.contains_key(key) {
                            properties.insert(key.clone(), prop.clone());
                        }
                    }
                }
            }
            let required_of = |v: &Value| -> Vec<String> {
                v.get("required").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
            };
            let mut required = required_of(&vs[0]);
            for v in &vs[1..] {
                let r = required_of(v);
                required.retain(|k| r.contains(k));
            }
            let mut out = Map::new();
            out.insert("type".into(), json!("object"));
            out.insert("properties".into(), Value::Object(properties));
            if !required.is_empty() {
                out.insert("required".into(), json!(required));
            }
            if let Some(d) = s.get("description") {
                if d.as_str().map(|x| !x.is_empty()).unwrap_or(true) {
                    out.insert("description".into(), d.clone());
                }
            }
            Value::Object(out)
        }
        _ => {
            let mut out = Map::new();
            out.insert("type".into(), json!("object"));
            out.insert("properties".into(), json!({}));
            if let Some(obj) = s.as_object() {
                for (k, v) in obj {
                    out.insert(k.clone(), v.clone());
                }
            }
            Value::Object(out)
        }
    }
}

/// Strict ISO-8601 (`YYYY-MM-DDTHH:MM:SS[.fff](Z|±HH:MM)`) -> epoch milliseconds.
pub fn parse_iso_millis(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let num = |a: usize, z: usize| -> Option<i64> { s.get(a..z)?.parse::<i64>().ok() };
    let (y, mo, d, h, mi, se) = (num(0, 4)?, num(5, 7)?, num(8, 10)?, num(11, 13)?, num(14, 16)?, num(17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 59 {
        return None;
    }
    let mut i = 19;
    let mut ms: i64 = 0;
    if b.get(i) == Some(&b'.') {
        let start = i + 1;
        let mut end = start;
        while end < b.len() && b[end].is_ascii_digit() {
            end += 1;
        }
        if end == start {
            return None;
        }
        let frac = &s[start..end.min(start + 3)];
        ms = format!("{:0<3}", frac).parse().ok()?;
        i = end;
    }
    let offset_min: i64 = match b.get(i) {
        Some(b'Z') if i + 1 == b.len() => 0,
        Some(sign @ (b'+' | b'-')) if b.len() == i + 6 && b[i + 3] == b':' => {
            let oh = num(i + 1, i + 3)?;
            let om = num(i + 4, i + 6)?;
            let total = oh * 60 + om;
            if *sign == b'+' { total } else { -total }
        }
        _ => return None,
    };
    // Days from civil (Howard Hinnant's algorithm).
    let yy = if mo <= 2 { y - 1 } else { y };
    let era = if yy >= 0 { yy } else { yy - 399 } / 400;
    let yoe = yy - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let secs = days * 86400 + h * 3600 + mi * 60 + se - offset_min * 60;
    Some(secs * 1000 + ms)
}

fn part_text(p: &Value) -> String {
    match p.get("type").and_then(Value::as_str) {
        Some("text") => p.get("text").and_then(Value::as_str).unwrap_or("").to_string(),
        Some("tool_use") => format!("[tool_use {}]", p.get("name").and_then(Value::as_str).unwrap_or("")),
        Some("tool_result") => match p.get("content") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Array(a)) => a.iter().map(|x| x.get("text").and_then(Value::as_str).unwrap_or("")).collect(),
            _ => String::new(),
        },
        _ => String::new(),
    }
}

/// Claude Code transcript JSONL -> pi messages (`now` is the timestamp fallback).
pub fn transcript_messages(text: &str, now: i64) -> Value {
    let mut out = Vec::new();
    for line in text.split('\n') {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(entry) = serde_json::from_str::<Value>(line) else { continue };
        let kind = entry.get("type").and_then(Value::as_str);
        let Some(msg) = entry.get("message").filter(|m| !m.is_null()) else { continue };
        if kind != Some("user") && kind != Some("assistant") {
            continue;
        }
        let parts: Vec<String> = match msg.get("content") {
            Some(Value::String(s)) => vec![s.clone()],
            Some(Value::Array(a)) => a.iter().map(part_text).collect(),
            _ => vec![],
        };
        let text = parts.into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
        if text.is_empty() {
            continue;
        }
        let ts = entry.get("timestamp").and_then(Value::as_str).and_then(parse_iso_millis).unwrap_or(now);
        let role = if msg.get("role").and_then(Value::as_str) == Some("assistant") { "assistant" } else { "user" };
        let content = if role == "user" { json!(text) } else { json!([{ "type": "text", "text": text }]) };
        out.push(json!({ "role": role, "content": content, "timestamp": ts }));
    }
    json!({ "messages": out })
}

pub fn op_mcp_input_schema(input: &[u8]) -> Vec<u8> {
    match serde_json::from_slice::<Value>(input) {
        Ok(v) => serde_json::to_vec(&mcp_input_schema(v.get("schema").unwrap_or(&Value::Null))).unwrap_or_default(),
        Err(e) => crate::error_document(&format!("invalid json: {e}")),
    }
}

pub fn op_transcript_messages(input: &[u8]) -> Vec<u8> {
    match serde_json::from_slice::<Value>(input) {
        Ok(v) => {
            let text = v.get("text").and_then(Value::as_str).unwrap_or("");
            let now = v.get("now").and_then(|n| n.as_i64().or_else(|| n.as_f64().map(|f| f as i64))).unwrap_or(0);
            serde_json::to_vec(&transcript_messages(text, now)).unwrap_or_default()
        }
        Err(e) => crate::error_document(&format!("invalid json: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_parsing_matches_known_epochs() {
        assert_eq!(parse_iso_millis("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_iso_millis("2026-11-28T00:00:01.5Z"), Some(1795824001500));
        assert_eq!(parse_iso_millis("2026-11-28T03:00:00+03:00"), Some(1795824000000));
        assert_eq!(parse_iso_millis("not a date"), None);
        assert_eq!(parse_iso_millis("2026-13-01T00:00:00Z"), None);
    }

    #[test]
    fn union_schema_is_flattened_with_enum_discriminator_and_common_required() {
        let s = json!({ "anyOf": [
            { "type": "object", "properties": { "op": { "const": "a", "type": "string" }, "x": { "type": "string" } }, "required": ["op", "x"] },
            { "type": "object", "properties": { "op": { "const": "b", "type": "string" } }, "required": ["op"] }
        ]});
        let r = mcp_input_schema(&s);
        assert_eq!(r["type"], "object");
        assert_eq!(r["properties"]["op"]["enum"], json!(["a", "b"]));
        assert_eq!(r["required"], json!(["op"]));
    }

    #[test]
    fn transcript_skips_noise_and_keeps_roles() {
        let t = "\n{bad\n{\"type\":\"summary\"}\n{\"type\":\"user\",\"timestamp\":\"1970-01-01T00:00:01Z\",\"message\":{\"role\":\"user\",\"content\":\"hi\"}}\n{\"type\":\"assistant\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"yo\"},{\"type\":\"tool_use\",\"name\":\"Read\"}]}}\n";
        let r = transcript_messages(t, 7);
        assert_eq!(r["messages"][0], json!({ "role": "user", "content": "hi", "timestamp": 1000 }));
        assert_eq!(r["messages"][1]["content"][0]["text"], "yo\n[tool_use Read]");
        assert_eq!(r["messages"][1]["timestamp"], 7);
    }
}

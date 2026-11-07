//! RF-WASM-10 - the CONTEXT registry core, ported from src/repl/context-store.ts
//! (key derivation + topic matching) and src/repl/context.ts (read-back
//! parsing).
//!
//! Only the PURE surface moved. The parts that need the host - the SHA-256
//! hashing of the compact form, the file system, the sub-LLM - stay in the
//! shell; the core imports NOTHING from the host (RF-WASM-01).
//!
//! The JavaScript semantics are reproduced EXACTLY, because the TypeScript
//! implementation is the executable specification:
//!   * String.prototype.toLowerCase plus the /[^a-z0-9]+/g word tokenizer;
//!   * the Jaccard overlap on topic tokens (three characters or more);
//!   * Number.parseInt and Node's forgiving base64 decoder.

use serde_json::{json, Value};
use std::collections::HashSet;

/// The stopwords skipped by the key derivation (mirrors the Lua/Python helpers).
const STOPWORDS: &[&str] = &[
    "a", "an", "and", "or", "of", "for", "in", "on", "with", "as", "at", "by",
    "from", "that", "this", "it", "its", "is", "are", "be", "into", "via", "per",
    "to", "the", "an",
];

/// The generic single-word denylist (mirrors state.validate_key).
const GENERIC: &[&str] = &["tmp", "data", "test", "fix", "key", "value", "tmp_data"];

/// The minimum key length (mirrors RF-100/201).
const KEY_MIN: usize = 12;

fn is_stopword(word: &str) -> bool {
    STOPWORDS.contains(&word)
}

/// Lowercase, keep [a-z0-9], and collapse every run into one separator - the
/// JavaScript text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").
fn words_of(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut current = String::new();
    for ch in text.to_lowercase().chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            current.push(ch);
        } else if !current.is_empty() {
            out.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

/// Lowercase and drop every character outside [a-z0-9] - the JavaScript
/// prefix.toLowerCase().replace(/[^a-z0-9]/g, "").
fn alnum_lower(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .collect()
}

/// The key sanitizer: every run of characters outside [a-z0-9_] becomes one
/// underscore, consecutive underscores collapse, and the ends are trimmed.
fn sanitize_key(text: &str) -> String {
    let mut step1 = String::new();
    let mut in_run = false;
    for ch in text.to_lowercase().chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' {
            step1.push(ch);
            in_run = false;
        } else if !in_run {
            step1.push('_');
            in_run = true;
        }
    }
    let mut step2 = String::new();
    let mut previous_was_underscore = false;
    for ch in step1.chars() {
        if ch == '_' {
            if !previous_was_underscore {
                step2.push(ch);
            }
            previous_was_underscore = true;
        } else {
            step2.push(ch);
            previous_was_underscore = false;
        }
    }
    step2.trim_matches('_').to_string()
}

/// The key shape contract: a lowercase letter followed by [a-z0-9_].
fn is_valid_key(key: &str) -> bool {
    let mut chars = key.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// context-store.ts::suggestMnemonicKey - the mnemonic key derivation.
pub fn suggest_mnemonic_key(intent: &str, prefix: Option<&str>, rf: Option<&str>) -> String {
    let raw_words = words_of(intent);
    let mut significant: Vec<String> = Vec::new();
    for word in &raw_words {
        if word.len() >= 3 && !is_stopword(word) && !significant.contains(word) {
            significant.push(word.clone());
        }
    }
    let picked: Vec<String> = if significant.len() >= 4 {
        vec![
            significant[0].clone(),
            significant[significant.len() - 2].clone(),
            significant[significant.len() - 1].clone(),
        ]
    } else if !significant.is_empty() {
        significant.iter().take(3).cloned().collect()
    } else {
        raw_words.iter().take(3).cloned().collect()
    };

    let prefix_key = prefix.map(alnum_lower).unwrap_or_default();
    let rf_key = rf.map(alnum_lower).unwrap_or_default();
    let base = picked.join("_");
    let mut parts: Vec<&str> = Vec::new();
    if !prefix_key.is_empty() {
        parts.push(prefix_key.as_str());
    }
    if !rf_key.is_empty() {
        parts.push(rf_key.as_str());
    }
    if !base.is_empty() {
        parts.push(base.as_str());
    }
    let mut key = sanitize_key(&parts.join("_"));

    // Pad a short key with the next raw words (the JavaScript loop stops at
    // three words and skips the stopwords).
    if key.len() < KEY_MIN && picked.len() < 3 {
        let limit = raw_words.len().min(3);
        for word in raw_words.iter().skip(picked.len()).take(limit - picked.len()) {
            if key.len() >= KEY_MIN {
                break;
            }
            if !word.is_empty() && !is_stopword(word) {
                key = format!("{key}_{word}");
            }
        }
    }
    if !is_valid_key(&key) {
        key = format!("fix_{key}");
    }
    if GENERIC.contains(&key.as_str()) {
        key = format!("{key}_context");
    }
    key
}

/// The topic tokens (three characters or more) used for the overlap score.
fn topic_tokens(text: &str) -> HashSet<String> {
    words_of(text).into_iter().filter(|w| w.len() >= 3).collect()
}

/// The Jaccard similarity of the topic tokens.
fn topic_overlap(a: &str, b: &str) -> f64 {
    let tokens_a = topic_tokens(a);
    let tokens_b = topic_tokens(b);
    if tokens_a.is_empty() || tokens_b.is_empty() {
        return 0.0;
    }
    let intersection = tokens_a.iter().filter(|w| tokens_b.contains(*w)).count() as f64;
    let union = tokens_a.len() as f64 + tokens_b.len() as f64 - intersection;
    if union == 0.0 {
        0.0
    } else {
        intersection / union
    }
}

/// The TypeScript type guard isCompactedContext.
fn is_compacted_context(value: &Value) -> bool {
    let Some(object) = value.as_object() else {
        return false;
    };
    let has_string = |field: &str| object.get(field).and_then(|v| v.as_str()).is_some();
    has_string("kind")
        && has_string("captured_at")
        && has_string("body_hash")
        && has_string("preview")
        && object.get("body_length").and_then(|v| v.as_number()).is_some()
        && has_string("intent")
}

/// context-store.ts::findContextByTopic - the topic-overlap lookup. The first
/// entry with the highest score wins (the JavaScript loop keeps the first
/// maximum because it only replaces on a strictly greater score).
pub fn find_context_by_topic(
    entries: &[(String, Value)],
    topic: &str,
    min_overlap: f64,
    rf_tag: Option<&str>,
) -> Option<(String, Value)> {
    let mut best: Option<(String, Value, f64)> = None;
    for (key, value) in entries {
        if !is_compacted_context(value) {
            continue;
        }
        if let Some(tag) = rf_tag {
            if !tag.is_empty() {
                let meta_rf = value
                    .get("meta")
                    .and_then(|meta| meta.get("rf"))
                    .and_then(|rf| rf.as_str());
                if meta_rf != Some(tag) {
                    continue;
                }
            }
        }
        let intent = value.get("intent").and_then(|v| v.as_str()).unwrap_or("");
        let score = topic_overlap(topic, intent);
        if score < min_overlap {
            continue;
        }
        let better = match &best {
            None => true,
            Some((_, _, best_score)) => score > *best_score,
        };
        if better {
            best = Some((key.clone(), value.clone(), score));
        }
    }
    best.map(|(key, value, _)| (key, value))
}

/// The JavaScript WhiteSpace and LineTerminator set (String.prototype.trim).
fn is_js_space(ch: char) -> bool {
    matches!(ch,
        '\u{9}' | '\u{A}' | '\u{B}' | '\u{C}' | '\u{D}' | '\u{20}' | '\u{A0}' | '\u{1680}'
        | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}'
        | '\u{3000}' | '\u{FEFF}')
}

fn js_trim(text: &str) -> &str {
    text.trim_matches(is_js_space)
}

/// Node's forgiving base64 decoder: the characters outside the alphabet are
/// ignored and the payload stops at the first padding character.
fn base64_decode(text: &str) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity(text.len() * 3 / 4);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    for ch in text.chars() {
        if ch == '=' {
            break;
        }
        let Some(value) = base64_value(ch) else {
            continue;
        };
        buffer = ((buffer << 6) | value) & 0x00FF_FFFF;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buffer >> bits) & 0xFF) as u8);
        }
    }
    out
}

fn base64_value(ch: char) -> Option<u32> {
    match ch {
        'A'..='Z' => Some(ch as u32 - 'A' as u32),
        'a'..='z' => Some(ch as u32 - 'a' as u32 + 26),
        '0'..='9' => Some(ch as u32 - '0' as u32 + 52),
        '+' => Some(62),
        '/' => Some(63),
        _ => None,
    }
}

/// JavaScript's Number.parseInt(text, 10): leading whitespace, an optional
/// sign, then digits. Anything else is NaN, which the caller turns into zero.
fn parse_int_or_zero(text: &str) -> i64 {
    let trimmed = text.trim_start_matches(is_js_space);
    let mut chars = trimmed.chars().peekable();
    let mut sign = 1i64;
    if let Some(&first) = chars.peek() {
        if first == '+' || first == '-' {
            if first == '-' {
                sign = -1;
            }
            chars.next();
        }
    }
    let mut value: i64 = 0;
    let mut digits = 0;
    for ch in chars {
        let Some(digit) = ch.to_digit(10) else {
            break;
        };
        value = value.saturating_mul(10).saturating_add(digit as i64);
        digits += 1;
    }
    if digits == 0 {
        0
    } else {
        sign * value
    }
}

/// context.ts::parseContextReadOutput - the read-back of the rolling context.
pub fn parse_context_read_output(output: &str) -> Option<(String, i64)> {
    let trimmed = js_trim(output);
    if trimmed.is_empty() {
        return None;
    }
    let mut lines = trimmed.split('\n');
    let encoded = lines.next().unwrap_or("");
    let turn_text = lines.next().unwrap_or("");
    let general = String::from_utf8_lossy(&base64_decode(encoded)).into_owned();
    if general.is_empty() {
        return None;
    }
    Some((general, parse_int_or_zero(turn_text)))
}

fn parse_input(input: &[u8]) -> Result<Value, Vec<u8>> {
    serde_json::from_slice(input).map_err(|e| crate::error_document(&format!("invalid json: {e}")))
}

/// op::CONTEXT_SUGGEST_KEY - input {"intent": "...", "prefix": "...", "rf": "..."}.
pub fn op_context_suggest_key(input: &[u8]) -> Vec<u8> {
    let parsed = match parse_input(input) {
        Ok(value) => value,
        Err(error) => return error,
    };
    let intent = parsed.get("intent").and_then(|v| v.as_str()).unwrap_or("");
    let prefix = parsed.get("prefix").and_then(|v| v.as_str());
    let rf = parsed.get("rf").and_then(|v| v.as_str());
    let key = suggest_mnemonic_key(intent, prefix, rf);
    serde_json::to_vec(&json!({ "key": key })).unwrap_or_default()
}

/// op::CONTEXT_FIND_BY_TOPIC - input {"entries": [[key, entry], ...], "topic":
/// "...", "minOverlap": 0.4, "rfTag": "..."}. The response carries the
/// matched entry, or null when nothing overlaps.
pub fn op_context_find_by_topic(input: &[u8]) -> Vec<u8> {
    let parsed = match parse_input(input) {
        Ok(value) => value,
        Err(error) => return error,
    };
    let topic = parsed.get("topic").and_then(|v| v.as_str()).unwrap_or("");
    let min_overlap = parsed.get("minOverlap").and_then(|v| v.as_f64()).unwrap_or(0.4);
    let rf_tag = parsed.get("rfTag").and_then(|v| v.as_str());
    let mut entries: Vec<(String, Value)> = Vec::new();
    if let Some(list) = parsed.get("entries").and_then(|v| v.as_array()) {
        for item in list {
            let Some(pair) = item.as_array() else {
                continue;
            };
            if pair.len() != 2 {
                continue;
            }
            entries.push((pair[0].as_str().unwrap_or("").to_string(), pair[1].clone()));
        }
    }
    match find_context_by_topic(&entries, topic, min_overlap, rf_tag) {
        Some((key, compact)) => {
            serde_json::to_vec(&json!({ "key": key, "compact": compact })).unwrap_or_default()
        }
        None => b"null".to_vec(),
    }
}

/// op::CONTEXT_PARSE_READ_OUTPUT - input {"output": "..."}.
pub fn op_context_parse_read_output(input: &[u8]) -> Vec<u8> {
    let parsed = match parse_input(input) {
        Ok(value) => value,
        Err(error) => return error,
    };
    let output = parsed.get("output").and_then(|v| v.as_str()).unwrap_or("");
    let value = match parse_context_read_output(output) {
        Some((general, turn)) => json!({ "context": { "general": general, "turn": turn } }),
        None => json!({ "context": Value::Null }),
    };
    serde_json::to_vec(&value).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_key_keeps_the_significant_words() {
        assert_eq!(
            suggest_mnemonic_key("analysis of polyrepl scope and architecture", None, None),
            "analysis_scope_architecture"
        );
    }

    #[test]
    fn a_key_that_starts_with_a_digit_gets_the_fix_prefix() {
        assert_eq!(
            suggest_mnemonic_key("2024 annual planning report review", None, None),
            "fix_2024_report_review"
        );
    }

    #[test]
    fn a_generic_key_is_suffixed_with_context() {
        assert_eq!(suggest_mnemonic_key("tmp", None, None), "tmp_context");
    }

    #[test]
    fn an_empty_intent_still_yields_a_valid_key() {
        assert_eq!(suggest_mnemonic_key("", None, None), "fix_");
    }

    #[test]
    fn the_prefix_and_the_rf_are_part_of_the_key() {
        let key = suggest_mnemonic_key("fix the preview header", Some("RF-171"), None);
        assert_eq!(key, "rf171_fix_preview_header");
    }

    #[test]
    fn the_overlap_is_the_jaccard_index_of_the_topic_tokens() {
        assert_eq!(topic_overlap("alpha beta gamma delta", "alpha beta gamma delta"), 1.0);
        assert_eq!(topic_overlap("alpha beta", "gamma delta"), 0.0);
    }

    #[test]
    fn the_read_back_parses_the_base64_and_the_turn() {
        let parsed = parse_context_read_output("Z2VuZXJhbCBjb250ZXh0IHRleHQ=\n3");
        assert_eq!(parsed, Some(("general context text".to_string(), 3)));
    }

    #[test]
    fn an_empty_read_back_is_no_context() {
        assert_eq!(parse_context_read_output("   \n  "), None);
    }

    #[test]
    fn a_turn_that_is_not_a_number_is_zero() {
        let parsed = parse_context_read_output("Z2VuZXJhbCBjb250ZXh0IHRleHQ=\nnot-a-number");
        assert_eq!(parsed, Some(("general context text".to_string(), 0)));
    }
}

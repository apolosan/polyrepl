//! RF-WASM-01 — the REPL wire protocol, ported from `src/repl/protocol.ts`.
//!
//! The protocol is framing, never payload: one sentinel per turn, hex-encoded
//! payloads, and noise stripping (banner/prompt/echo/frames). Porting it into
//! the core removes the regex work from the host's hot path and guarantees the
//! framing rules live in exactly ONE implementation.

use crate::i18n::Locale;
use serde_json::{json, Value};

/// The sentinel kinds the protocol defines.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Sentinel {
    Ok { nonce: String, payload: Option<String> },
    Err { nonce: String, error: String },
    Req { nonce: String, payload: String },
}

/// Decode a hex string exactly like Node's `Buffer.from(hex, "hex")`:
/// decode valid pairs from the start and STOP at the first invalid character.
pub fn hex_decode(hex: &str) -> String {
    let bytes = hex.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len() / 2);
    let mut i = 0usize;
    while i + 1 < bytes.len() {
        let hi = match (bytes[i] as char).to_digit(16) {
            Some(d) => d,
            None => break,
        };
        let lo = match (bytes[i + 1] as char).to_digit(16) {
            Some(d) => d,
            None => break,
        };
        out.push(((hi << 4) | lo) as u8);
        i += 2;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Encode a string as lowercase hex (Node's `Buffer.from(s, "utf8").toString("hex")`).
#[allow(dead_code)] // Reserved for the hex-encode op; used by the Rust test suite.
pub fn hex_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.as_bytes() {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn is_hex(ch: u8) -> bool {
    ch.is_ascii_digit() || (b'a'..=b'f').contains(&ch) || (b'A'..=b'F').contains(&ch)
}

/// Parse one sentinel frame.
///
/// The TypeScript original uses `^<<PREFIX:([0-9a-f]+):(OK(?::([0-9a-f]*))?|ERR:([0-9a-f]*)|REQ:([0-9a-f]*))>>$`.
pub fn parse_sentinel_line(line: &str, prefix: &str) -> Option<Sentinel> {
    let trimmed = line.strip_suffix('\r').unwrap_or(line);
    let head = format!("<<{prefix}:");
    if !trimmed.starts_with(&head) || !trimmed.ends_with(">>") {
        return None;
    }
    let inner = &trimmed[head.len()..trimmed.len() - 2];

    let (nonce, rest) = inner.split_once(':')?;
    if nonce.is_empty() || !nonce.bytes().all(is_hex) {
        return None;
    }

    if let Some(payload) = rest.strip_prefix("OK:") {
        if !payload.bytes().all(is_hex) {
            return None;
        }
        let decoded = if payload.is_empty() {
            None
        } else {
            Some(hex_decode(payload))
        };
        return Some(Sentinel::Ok { nonce: nonce.to_string(), payload: decoded });
    }
    if rest == "OK" {
        return Some(Sentinel::Ok { nonce: nonce.to_string(), payload: None });
    }
    if let Some(payload) = rest.strip_prefix("ERR:") {
        if !payload.bytes().all(is_hex) {
            return None;
        }
        return Some(Sentinel::Err { nonce: nonce.to_string(), error: hex_decode(payload) });
    }
    if let Some(payload) = rest.strip_prefix("REQ:") {
        if !payload.bytes().all(is_hex) {
            return None;
        }
        return Some(Sentinel::Req { nonce: nonce.to_string(), payload: hex_decode(payload) });
    }
    None
}

/// The frame-line pattern the noise stripper removes.
///
/// The TypeScript original is:
/// `/^<<(?:LUAREPL|PYREPL|JSREPL)(?::[0-9a-f]+:(?:OK|ERR|REQ)(?::[0-9a-f]*)?>>|_RET>>[0-9a-f]*)$/`
///
/// Note the `$` binds to the SECOND alternative only — the `<<PREFIX...>>`
/// form is anchored at the START but NOT at the end. This port keeps that
/// asymmetry exactly: a frame line is removed even when trailing text follows.
fn is_frame_line(line: &str) -> bool {
    // Alternative B: `_RET>>[0-9a-f]*$` — the marker may appear anywhere and
    // the remainder must be hex digits up to the end of the line.
    let mut cursor = 0usize;
    while let Some(idx) = line[cursor..].find("_RET>>") {
        let abs = cursor + idx;
        if line[abs + 6..].bytes().all(is_hex) {
            return true;
        }
        cursor = abs + 6;
    }
    match_frame_a(line)
}

/// Alternative A: `^<<PREFIX(:NONCE:KIND[:PAYLOAD])?>>` — anchored at the start.
fn match_frame_a(line: &str) -> bool {
    let Some(rest) = line.strip_prefix("<<") else { return false };
    for prefix in ["LUAREPL", "PYREPL", "JSREPL"] {
        let Some(tail) = rest.strip_prefix(prefix) else { continue };
        // `<<PREFIX>>`
        if tail.starts_with(">>") {
            return true;
        }
        let Some(after) = tail.strip_prefix(':') else { continue };
        let Some(nonce_end) = after.find(':') else { continue };
        let nonce = &after[..nonce_end];
        if nonce.is_empty() || !nonce.bytes().all(is_hex) {
            continue;
        }
        let body = &after[nonce_end + 1..];
        // The `>>` terminator closes the frame; anything after it is allowed
        // (the TypeScript regex is not end-anchored for this alternative).
        let Some(end) = body.find(">>") else { continue };
        let kind_part = &body[..end];
        let (kind, payload) = match kind_part.find(':') {
            Some(c) => (&kind_part[..c], Some(&kind_part[c + 1..])),
            None => (kind_part, None),
        };
        if !matches!(kind, "OK" | "ERR" | "REQ") {
            continue;
        }
        if let Some(p) = payload {
            if !p.bytes().all(is_hex) {
                continue;
            }
        }
        return true;
    }
    false
}

/// Options for `strip_repl_noise`.
pub struct StripOptions<'a> {
    /// True on the FIRST read of a session (the interpreter banner is present).
    pub first_read: bool,
    /// The physical line that was written, used to detect the REPL echo.
    pub sent_line: Option<&'a str>,
}

/// Strip REPL noise from a raw stream: the opening banner, prompt prefixes, the
/// echoed input line, and protocol frames.
pub fn strip_repl_noise(raw: &str, opts: &StripOptions<'_>) -> String {
    let mut out: String = raw.replace('\r', "");

    if opts.first_read {
        // `^Lua \d+\.\d+[^\n]*\n`
        if let Some(rest) = out.strip_prefix("Lua ") {
            if let Some(idx) = rest.find('\n') {
                let head = &rest[..idx];
                let mut chars = head.chars();
                let mut digits = 0usize;
                let mut dotted = false;
                for ch in chars.by_ref() {
                    if ch.is_ascii_digit() {
                        digits += 1;
                        if dotted {
                            break;
                        }
                    } else if ch == '.' && digits > 0 && !dotted {
                        dotted = true;
                        digits = 0;
                    } else {
                        break;
                    }
                }
                if dotted {
                    out = rest[idx + 1..].to_string();
                }
            }
        }
    }

    // `^(?:> )+`
    out = strip_prompt_prefix(&out);

    // Echo removal: the REPL echoes the written line back. Byte-exact matching
    // is impossible because readline duplicates a character at every wrap
    // boundary, so the first 24 chars are compared.
    if let Some(sent) = opts.sent_line {
        let sent = sent.replace('\r', "");
        let sent = sent.trim_end_matches('\n');
        if !sent.is_empty() {
            let head: String = sent.chars().take(24).collect();
            let first_line = match out.find('\n') {
                Some(nl) => out[..nl].to_string(),
                None => out.clone(),
            };
            if first_line.starts_with(&head) {
                out = match out.find('\n') {
                    Some(nl) => out[nl + 1..].to_string(),
                    None => String::new(),
                };
            }
        }
    }

    // Collapse a prompt-only line left behind by the echo removal.
    out = strip_prompt_prefix(&out);
    if let Some(rest) = out.strip_prefix("> \n") {
        out = rest.to_string();
    }
    out = strip_prompt_prefix(&out);

    // Line-exact frame removal — ordinary text containing "<<" survives.
    if out.contains("<<") {
        let kept: Vec<&str> = out
            .split('\n')
            .filter(|line| !is_frame_line(line))
            .collect();
        out = kept.join("\n");
    }
    out
}

/// Remove a leading run of `"> "` prompt fragments.
fn strip_prompt_prefix(s: &str) -> String {
    let mut rest = s;
    loop {
        if let Some(tail) = rest.strip_prefix("> ") {
            rest = tail;
        } else {
            return rest.to_string();
        }
    }
}

/// `op::PARSE_SENTINEL` — input `{"line": "...", "prefix": "LUAREPL"}`.
pub fn op_parse_sentinel(input: &[u8]) -> Vec<u8> {
    let parsed: Value = match serde_json::from_slice(input) {
        Ok(v) => v,
        Err(e) => return crate::error_document(&format!("invalid json: {e}")),
    };
    let line = parsed.get("line").and_then(|v| v.as_str()).unwrap_or("");
    let prefix = parsed
        .get("prefix")
        .and_then(|v| v.as_str())
        .unwrap_or("LUAREPL");
    let result = match parse_sentinel_line(line, prefix) {
        // The TypeScript `SentinelOk.payload` is OPTIONAL: when the frame
        // carries no payload the property is ABSENT (not null). The port keeps
        // that shape so both implementations are indistinguishable.
        Some(Sentinel::Ok { nonce, payload }) => match payload {
            Some(p) => json!({ "kind": "ok", "nonce": nonce, "payload": p }),
            None => json!({ "kind": "ok", "nonce": nonce }),
        },
        Some(Sentinel::Err { nonce, error }) => json!({ "kind": "err", "nonce": nonce, "error": error }),
        Some(Sentinel::Req { nonce, payload }) => json!({ "kind": "req", "nonce": nonce, "payload": payload }),
        None => json!({ "kind": null }),
    };
    serde_json::to_vec(&result).unwrap_or_default()
}

/// `op::STRIP_NOISE` — input `{"raw": "...", "firstRead": bool, "sentLine": "..."}`.
pub fn op_strip_noise(input: &[u8]) -> Vec<u8> {
    let parsed: Value = match serde_json::from_slice(input) {
        Ok(v) => v,
        Err(e) => return crate::error_document(&format!("invalid json: {e}")),
    };
    let raw = parsed.get("raw").and_then(|v| v.as_str()).unwrap_or("");
    let first_read = parsed.get("firstRead").and_then(|v| v.as_bool()).unwrap_or(false);
    let sent_line = parsed.get("sentLine").and_then(|v| v.as_str());
    let cleaned = strip_repl_noise(raw, &StripOptions { first_read, sent_line });
    serde_json::to_vec(&json!({ "text": cleaned })).unwrap_or_default()
}

/// The locale is carried by the envelope op, not by the protocol op.
#[allow(dead_code)]
fn _locale_marker() -> Locale {
    Locale::EnUs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_an_ok_sentinel() {
        let s = parse_sentinel_line("<<LUAREPL:deadbeef:OK>>", "LUAREPL").unwrap();
        assert_eq!(s, Sentinel::Ok { nonce: "deadbeef".into(), payload: None });
    }

    #[test]
    fn parses_an_ok_sentinel_with_a_payload() {
        let s = parse_sentinel_line("<<LUAREPL:deadbeef:OK:6869>>", "LUAREPL").unwrap();
        assert_eq!(s, Sentinel::Ok { nonce: "deadbeef".into(), payload: Some("hi".into()) });
    }

    #[test]
    fn parses_an_err_sentinel() {
        let s = parse_sentinel_line("<<LUAREPL:deadbeef:ERR:626f6f6d>>", "LUAREPL").unwrap();
        assert_eq!(s, Sentinel::Err { nonce: "deadbeef".into(), error: "boom".into() });
    }

    #[test]
    fn parses_a_req_sentinel() {
        let s = parse_sentinel_line("<<LUAREPL:deadbeef:REQ:61>>", "LUAREPL").unwrap();
        assert_eq!(s, Sentinel::Req { nonce: "deadbeef".into(), payload: "a".into() });
    }

    #[test]
    fn rejects_a_non_sentinel_line() {
        assert!(parse_sentinel_line("hello", "LUAREPL").is_none());
        assert!(parse_sentinel_line("<<LUAREPL:ZZ:OK>>", "LUAREPL").is_none());
        assert!(parse_sentinel_line("<<OTHER:deadbeef:OK>>", "LUAREPL").is_none());
    }

    #[test]
    fn strips_the_banner_prompt_and_echo() {
        let raw = "Lua 5.5.1  Copyright (C) 1994-2023 Lua.org, Inc.\n> print(1)\n1\n> ";
        let out = strip_repl_noise(
            raw,
            &StripOptions { first_read: true, sent_line: Some("print(1)") },
        );
        assert_eq!(out, "1\n> ");
    }

    #[test]
    fn removes_protocol_frames_but_keeps_ordinary_text() {
        let raw = "keep this << not a frame\n<<LUAREPL:deadbeef:OK>>\nkeep that";
        let out = strip_repl_noise(raw, &StripOptions { first_read: false, sent_line: None });
        assert_eq!(out, "keep this << not a frame\nkeep that");
    }

    #[test]
    fn hex_round_trips() {
        assert_eq!(hex_encode("hi"), "6869");
        assert_eq!(hex_decode("6869"), "hi");
        assert_eq!(hex_decode("686"), "h");
        assert_eq!(hex_decode("zz"), "");
    }
}

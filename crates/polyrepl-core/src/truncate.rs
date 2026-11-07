//! RF-WASM-01 — output truncation, ported from pi's `truncateHead`
//! (`@earendil-works/pi-coding-agent`, `core/tools/truncate.ts`).
//!
//! The truncation decides the 50KB/2000-line output cap of every REPL turn,
//! so the port must be byte-exact. The golden corpus captures pi's OWN
//! implementation; both this port and the TypeScript specification must
//! reproduce it.

use serde_json::{json, Value};

/// pi's default limits.
pub const DEFAULT_MAX_LINES: usize = 2000;
pub const DEFAULT_MAX_BYTES: usize = 50 * 1024;

/// Split for line counting: a trailing newline does NOT create an extra line.
fn split_lines_for_counting(content: &str) -> Vec<&str> {
    if content.is_empty() {
        return Vec::new();
    }
    let mut lines: Vec<&str> = content.split('\n').collect();
    if content.ends_with('\n') {
        lines.pop();
    }
    lines
}

/// Truncate content from the head (keep the first `max_lines` lines/bytes).
pub fn truncate_head(content: &str, max_lines: usize, max_bytes: usize) -> Value {
    let total_bytes = content.len();
    let lines = split_lines_for_counting(content);
    let total_lines = lines.len();

    if total_lines <= max_lines && total_bytes <= max_bytes {
        return json!({
            "content": content,
            "truncated": false,
            "truncatedBy": Value::Null,
            "totalLines": total_lines,
            "totalBytes": total_bytes,
            "outputLines": total_lines,
            "outputBytes": total_bytes,
            "lastLinePartial": false,
            "firstLineExceedsLimit": false,
            "maxLines": max_lines,
            "maxBytes": max_bytes,
        });
    }

    let first_line_bytes = lines.first().map(|l| l.len()).unwrap_or(0);
    if first_line_bytes > max_bytes {
        return json!({
            "content": "",
            "truncated": true,
            "truncatedBy": "bytes",
            "totalLines": total_lines,
            "totalBytes": total_bytes,
            "outputLines": 0,
            "outputBytes": 0,
            "lastLinePartial": false,
            "firstLineExceedsLimit": true,
            "maxLines": max_lines,
            "maxBytes": max_bytes,
        });
    }

    let mut output: Vec<&str> = Vec::new();
    let mut output_bytes_count = 0usize;
    let mut truncated_by = "lines";
    for (i, line) in lines.iter().enumerate() {
        if i >= max_lines {
            break;
        }
        let line_bytes = line.len() + if i > 0 { 1 } else { 0 };
        if output_bytes_count + line_bytes > max_bytes {
            truncated_by = "bytes";
            break;
        }
        output.push(line);
        output_bytes_count += line_bytes;
    }
    if output.len() >= max_lines && output_bytes_count <= max_bytes {
        truncated_by = "lines";
    }
    let output_content = output.join("\n");
    json!({
        "content": output_content,
        "truncated": true,
        "truncatedBy": truncated_by,
        "totalLines": total_lines,
        "totalBytes": total_bytes,
        "outputLines": output.len(),
        "outputBytes": output_content.len(),
        "lastLinePartial": false,
        "firstLineExceedsLimit": false,
        "maxLines": max_lines,
        "maxBytes": max_bytes,
    })
}

/// `op::TRUNCATE_HEAD` — input `{"content": "...", "maxLines": N, "maxBytes": N}`.
pub fn op_truncate_head(input: &[u8]) -> Vec<u8> {
    let parsed: Value = match serde_json::from_slice(input) {
        Ok(v) => v,
        Err(e) => return crate::error_document(&format!("invalid json: {e}")),
    };
    let content = parsed.get("content").and_then(|v| v.as_str()).unwrap_or("");
    let max_lines = parsed
        .get("maxLines")
        .and_then(|v| v.as_u64())
        .map(|v| v as usize)
        .unwrap_or(DEFAULT_MAX_LINES);
    let max_bytes = parsed
        .get("maxBytes")
        .and_then(|v| v.as_u64())
        .map(|v| v as usize)
        .unwrap_or(DEFAULT_MAX_BYTES);
    serde_json::to_vec(&truncate_head(content, max_lines, max_bytes)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_under_both_limits_is_returned_untouched() {
        let r = truncate_head("hello\nworld", DEFAULT_MAX_LINES, DEFAULT_MAX_BYTES);
        assert_eq!(r["truncated"], false);
        assert_eq!(r["content"], "hello\nworld");
        assert_eq!(r["totalLines"], 2);
    }

    #[test]
    fn the_line_limit_is_reported_as_lines() {
        let text = (0..50).map(|i| format!("l{i}")).collect::<Vec<_>>().join("\n");
        let r = truncate_head(&text, 5, DEFAULT_MAX_BYTES);
        assert_eq!(r["truncatedBy"], "lines");
        assert_eq!(r["outputLines"], 5);
    }

    #[test]
    fn a_first_line_over_the_byte_limit_yields_empty_content() {
        let r = truncate_head(&"x".repeat(100), DEFAULT_MAX_LINES, 10);
        assert_eq!(r["content"], "");
        assert_eq!(r["firstLineExceedsLimit"], true);
        assert_eq!(r["truncatedBy"], "bytes");
    }

    #[test]
    fn a_trailing_newline_does_not_create_an_extra_line() {
        let r = truncate_head("a\nb\n", DEFAULT_MAX_LINES, DEFAULT_MAX_BYTES);
        assert_eq!(r["totalLines"], 2);
    }
}

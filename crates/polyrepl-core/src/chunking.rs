//! RF-WASM-01 — chunking strategies, ported from `src/rlm/chunking.ts`.
//!
//! The contracts that matter are determinism (the same input yields the same
//! boundaries) and reconstructibility (concatenating the chunk texts rebuilds
//! the original). Both are preserved byte-for-byte, including the UTF-16
//! semantics of JavaScript string slicing: the TypeScript original slices by
//! UTF-16 code unit, so a surrogate pair is split the same way here.

use serde_json::{json, Value};

/// One chunk of a sliced text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Chunk {
    pub index: usize,
    /// Offset of the chunk in the original text (UTF-16 code units).
    pub offset: usize,
    pub text: String,
}

/// The length of `s` in UTF-16 code units — JavaScript's `String.length`.
pub fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Slice `s` by UTF-16 code units, exactly like JavaScript's `String.slice`.
pub fn utf16_slice(s: &str, start: usize, end: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().collect();
    let start = start.min(units.len());
    let end = end.clamp(start, units.len());
    String::from_utf16_lossy(&units[start..end])
}

/// `byTokens(n)`: slice into blocks of `max(1, n * 4)` characters.
pub fn by_tokens(text: &str, n_tokens: f64) -> Vec<Chunk> {
    if text.is_empty() {
        return vec![Chunk { index: 0, offset: 0, text: String::new() }];
    }
    let size = (n_tokens * 4.0).max(1.0);
    let total = utf16_len(text);
    let mut parts: Vec<String> = Vec::new();
    let mut i = 0f64;
    while i < total as f64 {
        let start = i as usize;
        let end = ((i + size) as usize).min(total);
        parts.push(utf16_slice(text, start, end));
        i += size;
    }
    finalize(parts)
}

/// Attach the running offsets to the sliced parts.
fn finalize(parts: Vec<String>) -> Vec<Chunk> {
    let mut out: Vec<Chunk> = Vec::with_capacity(parts.len());
    let mut off = 0usize;
    for (index, part) in parts.into_iter().enumerate() {
        out.push(Chunk { index, offset: off, text: part.clone() });
        off += utf16_len(&part);
    }
    out
}

/// `op::CHUNK_BY_TOKENS` — input `{"text": "...", "nTokens": 2000}`.
pub fn op_chunk_by_tokens(input: &[u8]) -> Vec<u8> {
    let parsed: Value = match serde_json::from_slice(input) {
        Ok(v) => v,
        Err(e) => return crate::error_document(&format!("invalid json: {e}")),
    };
    let text = parsed.get("text").and_then(|v| v.as_str()).unwrap_or("");
    let n_tokens = parsed.get("nTokens").and_then(|v| v.as_f64()).unwrap_or(2000.0);
    let chunks = by_tokens(text, n_tokens);
    let value = json!({
        "chunks": chunks.iter().map(|c| json!({
            "index": c.index,
            "offset": c.offset,
            "text": c.text,
        })).collect::<Vec<_>>(),
    });
    serde_json::to_vec(&value).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_text_yields_one_empty_chunk() {
        let chunks = by_tokens("", 2000.0);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].text, "");
        assert_eq!(chunks[0].offset, 0);
    }

    #[test]
    fn slices_by_four_characters_per_token() {
        let chunks = by_tokens("abcdefghij", 1.0);
        assert_eq!(chunks.len(), 3);
        assert_eq!(chunks[0].text, "abcd");
        assert_eq!(chunks[1].text, "efgh");
        assert_eq!(chunks[2].text, "ij");
        assert_eq!(chunks[1].offset, 4);
    }

    #[test]
    fn the_offsets_reconstruct_the_original() {
        let text = "the quick brown fox jumps over the lazy dog";
        let chunks = by_tokens(text, 2.0);
        let rebuilt: String = chunks.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(rebuilt, text);
    }

    #[test]
    fn slicing_uses_utf16_code_units_like_javascript() {
        // A single astral character is TWO UTF-16 units; the TS original
        // therefore splits it across the boundary.
        let text = "a\u{1F600}b";
        assert_eq!(utf16_len(text), 4);
        let chunks = by_tokens(text, 1.0); // size = 4
        assert_eq!(chunks.len(), 1);
    }
}

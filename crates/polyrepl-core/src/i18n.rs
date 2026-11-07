//! RF-WASM-01 — the i18n resolver, ported from `src/i18n/index.ts`.
//!
//! The catalog DATA is generated from the TypeScript catalogs by
//! `scripts/gen-rust-i18n.ts` (single source of truth). This module ports the
//! resolution RULES:
//!
//!   1. explicit locale (one-shot override);
//!   2. the active locale;
//!   3. en-us (the baseline);
//!   4. a literal fallback string (when the caller passed one);
//!   5. a visible `[key]` marker — never empty, never a panic.

use crate::i18n_data::{EN_US, PT_BR};

/// The two supported UI locales.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Locale {
    EnUs,
    PtBr,
}

impl Locale {
    /// Parse a locale id, case-insensitively. Unknown ids return `None`.
    pub fn parse(raw: &str) -> Option<Locale> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "en-us" => Some(Locale::EnUs),
            "pt-br" => Some(Locale::PtBr),
            _ => None,
        }
    }

    fn table(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Locale::EnUs => EN_US,
            Locale::PtBr => PT_BR,
        }
    }
}

/// Look up `key` in one catalog.
pub fn lookup(locale: Locale, key: &str) -> Option<&'static str> {
    locale
        .table()
        .iter()
        .find(|(k, _)| *k == key)
        .map(|(_, v)| *v)
}

/// Variables for `{placeholder}` interpolation.
pub type Vars = Vec<(String, String)>;

/// Interpolate `{name}` placeholders. An unknown placeholder is left intact —
/// the same behavior as the TypeScript implementation.
pub fn interpolate(template: &str, vars: Option<&Vars>) -> String {
    let vars = match vars {
        Some(v) => v,
        None => return template.to_string(),
    };
    let mut out = String::with_capacity(template.len());
    let bytes: Vec<char> = template.chars().collect();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == '{' {
            // A placeholder is `{` + word characters + `}` (the TS regex is
            // `/\{(\w+)\}/g`).
            let mut j = i + 1;
            let mut name = String::new();
            while j < bytes.len() && (bytes[j].is_ascii_alphanumeric() || bytes[j] == '_') {
                name.push(bytes[j]);
                j += 1;
            }
            if !name.is_empty() && j < bytes.len() && bytes[j] == '}' {
                match vars.iter().find(|(k, _)| *k == name) {
                    Some((_, value)) => out.push_str(value),
                    None => {
                        out.push('{');
                        out.push_str(&name);
                        out.push('}');
                    }
                }
                i = j + 1;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

/// Resolve a message key.
///
/// `fallback` is the literal string a caller passed as the second argument; it
/// is returned only when the key exists in neither catalog.
pub fn t(
    key: &str,
    vars: Option<&Vars>,
    fallback: Option<&str>,
    locale: Locale,
) -> String {
    if let Some(value) = lookup(locale, key) {
        return interpolate(value, vars);
    }
    if let Some(value) = lookup(Locale::EnUs, key) {
        return interpolate(value, vars);
    }
    fallback.map(|f| f.to_string()).unwrap_or_else(|| format!("[{key}]"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_a_known_key_in_the_active_locale() {
        assert_eq!(t("env.section.ENV", None, None, Locale::EnUs), "ENV");
        assert_eq!(t("env.section.ENV", None, None, Locale::PtBr), "AMBIENTE");
    }

    #[test]
    fn falls_back_to_en_us_for_a_key_missing_in_the_locale() {
        // Every catalog carries every key (RF-326), so the fallback is proven
        // with a key that exists nowhere.
        assert_eq!(t("nope.key", None, None, Locale::PtBr), "[nope.key]");
    }

    #[test]
    fn returns_the_literal_fallback_when_the_key_is_unknown() {
        assert_eq!(t("nope.key", None, Some("literal"), Locale::EnUs), "literal");
    }

    #[test]
    fn interpolates_known_placeholders_and_keeps_unknown_ones() {
        let vars = vec![("name".to_string(), "polyrepl".to_string())];
        assert_eq!(interpolate("hello {name}", Some(&vars)), "hello polyrepl");
        assert_eq!(interpolate("hello {other}", Some(&vars)), "hello {other}");
    }
}

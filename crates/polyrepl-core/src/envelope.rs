//! RF-WASM-01 — the per-turn envelope, ported from `src/repl/envelope.ts`.
//!
//! The envelope is the model's view of a turn (`[ENV]/[STATE]/[INPUT]/[OUTPUT]/
//! [END]`). It is rendered on EVERY turn, so it is one of the hottest pure
//! functions in the extension. Porting it into the core removes the string
//! assembly from the host and guarantees the wire format has ONE definition.
//!
//! The section ORDER is a contract (RF-06): ENV, MCP, HELPERS, SITUATION,
//! LEARNING, STATE, INPUT, RECOMMENDED_ACTIONS, OUTPUT, REFLECTION, CONTEXT,
//! END.

use crate::chunking::utf16_len;
use crate::i18n::{self, Locale, Vars};
use serde_json::{json, Value};

/// Hard budget for the `[ENV]` body, measured in bytes (RF-736).
pub const ENV_MAX_BYTES: usize = 240;

/// Maximum number of AGENT_STATE keys displayed in `[STATE]` (RF-320).
const MAX_DISPLAY_KEYS: usize = 20;

const FENCE_LUA: &str = "```lua";
const FENCE_PYTHON: &str = "```python";
const FENCE_JS: &str = "```javascript";
const FENCE_BASH: &str = "```bash";
const FENCE_JULIA: &str = "```julia";
const FENCE_LISP: &str = "```lisp";
const FENCE_TEXT: &str = "```text";
const FENCE_CLOSE: &str = "```";

/// One rendered section.
struct Section {
    label: &'static str,
    body: String,
    lang: Option<&'static str>,
}

/// The `env` descriptor of a turn. Mirrors the TypeScript union.
struct EnvSpec {
    lang: Option<String>,
    lua: Option<String>,
    py: Option<String>,
    ipykernel: Option<String>,
    jc: Option<String>,
    zmq: Option<String>,
    node: Option<String>,
    julia: Option<String>,
    sbcl: Option<String>,
    bash: Option<String>,
    rep: Option<String>,
    polyrepl: Option<String>,
    libs: Option<String>,
}

impl EnvSpec {
    fn from_value(v: &Value) -> EnvSpec {
        let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(|x| x.to_string());
        EnvSpec {
            lang: s("lang"),
            lua: s("lua"),
            py: s("py"),
            ipykernel: s("ipykernel"),
            jc: s("jc"),
            zmq: s("zmq"),
            node: s("node"),
            julia: s("julia"),
            sbcl: s("sbcl"),
            bash: s("bash"),
            rep: s("rep"),
            polyrepl: s("polyrepl"),
            libs: s("libs"),
        }
    }
}

/// The `[ENV]` body — runtime facts, in the canonical order.
fn env_body(env: &EnvSpec) -> String {
    let rep = env.rep.clone().unwrap_or_default();
    let polyrepl = env.polyrepl.clone().unwrap_or_default();
    let base = if env.lua.is_some() {
        format!("lua={} rep={rep} polyrepl={polyrepl}", env.lua.clone().unwrap_or_default())
    } else {
        match env.lang.as_deref() {
            Some("js") => format!(
                "lang=js node={} rep={rep} polyrepl={polyrepl}",
                env.node.clone().unwrap_or_default()
            ),
            Some("julia") => format!(
                "lang=julia julia={} rep={rep} polyrepl={polyrepl}",
                env.julia.clone().or_else(|| env.node.clone()).unwrap_or_else(|| "?".to_string())
            ),
            Some("lisp") => format!(
                "lang=lisp sbcl={} rep={rep} polyrepl={polyrepl}",
                env.sbcl.clone().or_else(|| env.node.clone()).unwrap_or_else(|| "?".to_string())
            ),
            Some("shell") => format!(
                "lang=shell bash={} rep={rep} polyrepl={polyrepl}",
                env.bash.clone().unwrap_or_default()
            ),
            _ => format!(
                "lang={} py={} ipykernel={} jc={} zmq={} rep={rep} polyrepl={polyrepl}",
                env.lang.clone().unwrap_or_default(),
                env.py.clone().unwrap_or_default(),
                env.ipykernel.clone().unwrap_or_default(),
                env.jc.clone().unwrap_or_default(),
                env.zmq.clone().unwrap_or_default()
            ),
        }
    };

    // The library segment is OPTIONAL and budgeted: it is DROPPED rather than
    // truncated mid-token when it does not fit.
    let libs_segment = match &env.libs {
        Some(libs) if !libs.is_empty() => format!(" libs={libs}"),
        _ => String::new(),
    };
    if utf16_len(&base) + utf16_len(&libs_segment) <= ENV_MAX_BYTES {
        format!("{base}{libs_segment}")
    } else {
        base
    }
}

/// The `[STATE]` body.
fn state_body(state_keys: &[String], agent_version: i64) -> String {
    let all = state_keys;
    let display: &[String] = if all.len() > MAX_DISPLAY_KEYS {
        &all[..MAX_DISPLAY_KEYS]
    } else {
        all
    };
    let ellipsis = if all.len() > MAX_DISPLAY_KEYS { "..." } else { "" };
    let keys_str = if display.is_empty() {
        String::new()
    } else {
        format!("{}{} ", display.join(", "), if ellipsis.is_empty() { "" } else { ", ..." })
    };
    format!(
        "AGENT_STATE keys: {keys_str}({} entries, AGENT_VERSION={agent_version})",
        all.len()
    )
}

/// The fence language for `[INPUT]`.
fn input_lang(env: &EnvSpec) -> &'static str {
    if env.lua.is_some() {
        "lua"
    } else {
        match env.lang.as_deref() {
            Some("js") => "javascript",
            Some("julia") => "julia",
            Some("lisp") => "lisp",
            Some("shell") => "bash",
            _ => "python",
        }
    }
}

/// Render one section.
fn render_section(section: &Section, locale: Locale) -> String {
    let display_label = i18n::t(&format!("env.section.{}", section.label), None, None, locale);
    let header = format!("## [{display_label}]");
    if section.body.is_empty() {
        return header;
    }
    let fence = match section.lang {
        Some("lua") => FENCE_LUA,
        Some("python") => FENCE_PYTHON,
        Some("javascript") => FENCE_JS,
        Some("bash") => FENCE_BASH,
        Some("julia") => FENCE_JULIA,
        Some("lisp") => FENCE_LISP,
        _ => FENCE_TEXT,
    };
    format!("{header}\n{fence}\n{}\n{FENCE_CLOSE}", section.body)
}

/// Build the envelope sections.
fn build_sections(input: &Value, locale: Locale) -> Vec<Section> {
    let env = EnvSpec::from_value(input.get("env").unwrap_or(&Value::Null));
    let state_keys: Vec<String> = input
        .get("stateKeys")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let agent_version = input.get("agentVersion").and_then(|v| v.as_i64()).unwrap_or(0);
    let text = |k: &str| input.get(k).and_then(|v| v.as_str()).map(|s| s.to_string());
    let present = |k: &str| input.get(k).and_then(|v| v.as_str()).is_some();

    let mut sections: Vec<Section> = Vec::new();
    sections.push(Section { label: "ENV", body: env_body(&env), lang: Some("text") });
    if present("mcp") {
        sections.push(Section {
            label: "MCP",
            body: text("mcp").unwrap_or_else(|| "(mcp surface unavailable)".to_string()),
            lang: Some("text"),
        });
    }
    if present("helpers") {
        sections.push(Section {
            label: "HELPERS",
            body: text("helpers").unwrap_or_else(|| "(helpers catalog unavailable)".to_string()),
            lang: Some("text"),
        });
    }
    if let Some(situation) = text("situation") {
        if !situation.is_empty() {
            sections.push(Section { label: "SITUATION", body: situation, lang: Some("text") });
        }
    }
    if present("learning") {
        sections.push(Section {
            label: "LEARNING",
            body: text("learning").unwrap_or_default(),
            lang: Some("text"),
        });
    }
    sections.push(Section { label: "STATE", body: state_body(&state_keys, agent_version), lang: Some("text") });
    sections.push(Section {
        label: "INPUT",
        body: text("input").unwrap_or_default(),
        lang: Some(input_lang(&env)),
    });
    if let Some(actions) = text("recommendedActions") {
        if !actions.is_empty() {
            sections.push(Section { label: "RECOMMENDED_ACTIONS", body: actions, lang: Some("text") });
        }
    }
    sections.push(Section { label: "OUTPUT", body: text("output").unwrap_or_default(), lang: Some("text") });
    if let Some(reflection) = text("reflection") {
        // RF-SF-06: the strict-follow switch replaces the advisory notice with the
        // mandatory one. The flag travels in the envelope input (camelCase, like the
        // TypeScript EnvelopeInput); a missing flag keeps the advisory default.
        let strict = input
            .get("strictFollowReflection")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let notice = if strict {
            i18n::t("strict_follow.reflection.notice", None, None, locale)
        } else {
            i18n::t("reflection.notice", None, None, locale)
        };
        sections.push(Section {
            label: "REFLECTION",
            body: format!("{reflection}\n\n{notice}"),
            lang: Some("text"),
        });
    }
    if let Some(context) = text("context") {
        sections.push(Section { label: "CONTEXT", body: context, lang: Some("text") });
    }
    sections.push(Section { label: "END", body: String::new(), lang: None });
    sections
}

/// Build the whole envelope (sections joined by a blank line).
pub fn build_envelope(input: &Value, locale: Locale) -> String {
    build_sections(input, locale)
        .iter()
        .map(|s| render_section(s, locale))
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// The interpolation variables a caller may pass (`vars` in the op payload).
fn vars_from(value: Option<&Value>) -> Option<Vars> {
    let obj = value?.as_object()?;
    Some(
        obj.iter()
            .map(|(k, v)| {
                let rendered = match v {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                (k.clone(), rendered)
            })
            .collect(),
    )
}

/// `op::BUILD_ENVELOPE` — the input mirrors the TypeScript `EnvelopeInput`.
pub fn op_build_envelope(input: &[u8]) -> Vec<u8> {
    let parsed: Value = match serde_json::from_slice(input) {
        Ok(v) => v,
        Err(e) => return crate::error_document(&format!("invalid json: {e}")),
    };
    let locale = parsed
        .get("locale")
        .and_then(|v| v.as_str())
        .and_then(Locale::parse)
        .unwrap_or(Locale::EnUs);
    let text = build_envelope(&parsed, locale);
    let vars = vars_from(parsed.get("vars"));
    let rendered = match vars {
        Some(v) => i18n::interpolate(&text, Some(&v)),
        None => text,
    };
    serde_json::to_vec(&json!({ "text": rendered })).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env_lua() -> Value {
        json!({ "lua": "5.5.1", "rep": "/tmp/x", "polyrepl": "0.26.0" })
    }

    #[test]
    fn renders_the_canonical_section_order() {
        let input = json!({
            "env": env_lua(),
            "stateKeys": ["a", "b"],
            "agentVersion": 3,
            "input": "print(1)",
            "output": "1",
        });
        let text = build_envelope(&input, Locale::EnUs);
        let labels: Vec<&str> = text
            .lines()
            .filter(|l| l.starts_with("## ["))
            .collect();
        assert_eq!(
            labels,
            vec!["## [ENV]", "## [STATE]", "## [INPUT]", "## [OUTPUT]", "## [END]"]
        );
    }

    #[test]
    fn the_state_body_reports_the_key_count_and_the_version() {
        let input = json!({
            "env": env_lua(),
            "stateKeys": ["a", "b"],
            "agentVersion": 3,
            "input": "x",
            "output": "y",
        });
        let text = build_envelope(&input, Locale::EnUs);
        assert!(text.contains("AGENT_STATE keys: a, b (2 entries, AGENT_VERSION=3)"));
    }

    #[test]
    fn the_state_body_truncates_the_displayed_keys_but_keeps_the_count() {
        let keys: Vec<String> = (0..60).map(|i| format!("k{i}")).collect();
        let input = json!({
            "env": env_lua(),
            "stateKeys": keys,
            "agentVersion": 1,
            "input": "x",
            "output": "y",
        });
        let text = build_envelope(&input, Locale::EnUs);
        assert!(text.contains("(60 entries"));
        assert!(text.contains("k19"));
        assert!(!text.contains("k20,"));
    }

    #[test]
    fn the_input_fence_follows_the_active_backend() {
        let py = json!({ "lang": "python", "py": "3.14", "ipykernel": "6", "jc": "1", "zmq": "27", "rep": "/r", "polyrepl": "0.1" });
        let input = json!({ "env": py, "stateKeys": [], "agentVersion": 1, "input": "x=1", "output": "" });
        let text = build_envelope(&input, Locale::EnUs);
        assert!(text.contains("```python\nx=1\n```"));
    }

    #[test]
    fn the_labels_follow_the_ui_locale() {
        let input = json!({ "env": env_lua(), "stateKeys": [], "agentVersion": 1, "input": "x", "output": "y" });
        let text = build_envelope(&input, Locale::PtBr);
        assert!(text.contains("## [AMBIENTE]"));
        assert!(text.contains("## [ENTRADA]"));
    }
}

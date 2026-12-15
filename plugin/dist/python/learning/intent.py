"""RF-2004 / RF-2007 / RF-2008 (change A): stable intent signature for action narratives.

The sub-LLM regenerates the action narrative on every turn, so two turns that do the same KIND of
work produce different strings and therefore different `action_id`s. Ranking by the raw id makes
`freq` stuck at 1 for every action and starves the top-K ranking (RF-2007) of its confidence signal.

`intent_signature` folds a narrative into a small bucket label so semantically equivalent actions
share one ranking key:

    "<verb-bucket>"                when no file/command target is named
    "<verb-bucket>:<basename>"     when the narrative names a concrete file

Unmatched narratives fall back to a normalised head clause, which is deliberately text-dependent so
unrelated actions never collapse into one bucket. The function is pure, deterministic and never
raises (RNF-2006): any input, including None or bytes, yields a non-empty string.
"""
import re

# Order matters: the most specific signal wins. Patterns are matched case-insensitively against the
# raw (lower-cased) narrative, so accented Portuguese text needs no normalisation to hit a bucket.
_PATTERNS = (
    ("set_state", ("state.set", "state_set", "registrou", "registrando",
                   "marcou no estado", "grava o estado")),
    ("run_tests", ("pytest", "vitest", "bateria de teste", "suíte de teste",
                   "suite de teste", "rodou os teste", "executou os teste",
                   "executa os teste", "testes passaram", "test suite")),
    ("run_build", ("bun run build", "tsc ", "--noemit", "compil",
                   "build do projeto", "node --check", "bundle")),
    ("shell_exec", ("subprocess", "comando do shell", "no terminal",
                    "via terminal", "sh.run", "shell.run")),
    ("write_file", ("write_file", "escreveu", "escrevendo", "gravou", "gravar",
                    "criou o arquivo", "criando", "sobrescrev", "modificou o arquivo",
                    "wrote ", "edited ")),
    ("read_file", ("read_file", "ler o arquivo", "lendo o arquivo", "leu o arquivo",
                   "abriu o arquivo", "abrir o arquivo", "exibindo o", "exibir o",
                   "leitura do arquivo", "abriu e leu", "abriu e exibiu", "leu e exibiu")),
    ("search_scan", ("varredura", "busca por", "procurou", "grep", "inspecion",
                     "inventário", "listou os", "listagem de", "mapeou", "escaneou")),
    ("diag_inspect", ("diagnostic", "investiga", "verificando", "verificou",
                      "confere", "checando", "conferir", "sanidade")),
)

_TARGET_RE = re.compile(r"([a-z0-9_./-]+\.(?:py|tsx|ts|js|json|jsonl|md|log|toml|yaml|yml|txt|sh))")
_PUNCT_RE = re.compile(r"[^0-9a-z\u00c0-\u00ff ]+")
_WS_RE = re.compile(r"\s+")
_FALLBACK_MAX = 60


def _normalize(text: str) -> str:
    """Lower-case, strip punctuation and collapse whitespace (accent-preserving)."""
    return _WS_RE.sub(" ", _PUNCT_RE.sub(" ", str(text or "").lower())).strip()


def intent_signature(text) -> str:
    """Return a stable bucket label for `text`. Never raises, never returns an empty string."""
    low = str(text or "").lower()
    bucket = None
    for name, keys in _PATTERNS:
        if any(key in low for key in keys):
            bucket = name
            break
    if bucket is None:
        head = _normalize(low.split(".")[0])[:_FALLBACK_MAX]
        bucket = "other:" + (head or "unknown")
    match = _TARGET_RE.search(low)
    if match:
        return "%s:%s" % (bucket, match.group(1).split("/")[-1][:40])
    return bucket

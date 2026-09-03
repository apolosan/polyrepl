"""libhub/catalog.py — declarative registry of Tier-1 + Tier-2 packages.

Every entry is the single source of truth for:
  - the package name as it appears in requirements.in / lockfile
  - the import name (top-level package)
  - the helpers.<pack> name where the wrapper lives
  - the list of public helpers functions exported by that pack

Tier 1: always-pinned in requirements.in; importable on first turn.
Tier 2: lazy-installed via libhub.ensure() the first time a helper is invoked.

RF-431, RF-432: schema is enforced — every entry must have the 6 keys.
"""

from typing import Any, Dict, List

# Tier 1 — always-pinned (matches src/python/requirements.in after Step 1)
_TIER_1: List[Dict[str, Any]] = [
    {
        "name": "plumbum",
        "tier": 1,
        "pip_name": "plumbum",
        "import_name": "plumbum",
        "pack": "shell",
        "helpers": ["cmd", "local", "pipe", "which", "run"],
        "note": "helpers.jq is also exposed via plumbum + system jq binary",
    },
    {
        "name": "schedule",
        "tier": 1,
        "pip_name": "schedule",
        "import_name": "schedule",
        "pack": "schedule",
        "helpers": ["every", "every_seconds", "every_minutes", "every_hours", "run_pending", "cancel"],
    },
    {
        "name": "trafilatura",
        "tier": 1,
        "pip_name": "trafilatura",
        "import_name": "trafilatura",
        "pack": "webextract",
        "helpers": ["text", "metadata", "extract"],
    },
    {
        "name": "feedparser",
        "tier": 1,
        "pip_name": "feedparser",
        "import_name": "feedparser",
        "pack": "feeds",
        "helpers": ["parse", "entries", "latest"],
    },
    {
        "name": "pdfplumber",
        "tier": 1,
        "pip_name": "pdfplumber",
        "import_name": "pdfplumber",
        "pack": "pdf",
        "helpers": ["text", "tables", "metadata", "pages"],
    },
    {
        "name": "PyPDF2",
        "tier": 1,
        "pip_name": "pypdf2",  # PyPI canonical name is lowercase
        "import_name": "PyPDF2",
        "pack": "pdf",
        "helpers": ["pypdf2_low_level"],
    },
    {
        "name": "duckdb",
        "tier": 1,
        "pip_name": "duckdb",
        "import_name": "duckdb",
        "pack": "duck",
        "helpers": ["sql", "read_csv", "read_parquet", "read_json"],
    },
    {
        "name": "polars",
        "tier": 1,
        "pip_name": "polars",
        "import_name": "polars",
        "pack": "df",
        "helpers": ["read_csv", "read_parquet", "scan_csv", "concat", "LazyFrame"],
    },
    {
        "name": "tenacity",
        "tier": 1,
        "pip_name": "tenacity",
        "import_name": "tenacity",
        "pack": "retry",
        "helpers": ["retry", "Retrying", "stop_after_attempt", "wait_exponential"],
    },
    {
        "name": "loguru",
        "tier": 1,
        "pip_name": "loguru",
        "import_name": "loguru",
        "pack": "log",
        "helpers": ["info", "warning", "error", "exception", "bind", "add_sink"],
    },
    {
        "name": "astor",
        "tier": 1,
        "pip_name": "astor",
        "import_name": "astor",
        "pack": "guard",
        "helpers": ["to_source", "round_trip"],
    },
    {
        "name": "httpx",
        "tier": 1,
        "pip_name": "httpx",
        "import_name": "httpx",
        "pack": "web",
        "helpers": ["httpx_get", "httpx_post", "httpx_session"],
    },
    {
        "name": "pydantic",
        "tier": 1,
        "pip_name": "pydantic",
        "import_name": "pydantic",
        "pack": "validate",
        "helpers": ["pydantic_validate", "pydantic_schema"],
    },
    {
        "name": "python-dateutil",
        "tier": 1,
        "pip_name": "python-dateutil",
        "import_name": "dateutil",
        "pack": "dates",
        "helpers": ["parse_relaxed", "relativedelta", "humanize"],
    },
]

# Tier 2 — lazy-installed on first use
_TIER_2: List[Dict[str, Any]] = [
    {
        "name": "paramiko",
        "tier": 2,
        "pip_name": "paramiko",
        "import_name": "paramiko",
        "pack": "ssh",
        "helpers": ["connect", "exec", "sftp_get", "sftp_put", "close"],
    },
    {
        "name": "fabric",
        "tier": 2,
        "pip_name": "fabric",
        "import_name": "fabric",
        "pack": "ssh",
        "helpers": ["fabric_connection"],
    },
    {
        "name": "watchdog",
        "tier": 2,
        "pip_name": "watchdog",
        "import_name": "watchdog",
        "pack": "watch",
        "helpers": ["observe", "start", "stop", "is_running"],
    },
    {
        "name": "playwright",
        "tier": 2,
        "pip_name": "playwright",
        "import_name": "playwright",
        "pack": "browser",
        "helpers": ["open", "fill", "click", "text", "screenshot", "close"],
    },
    {
        "name": "RestrictedPython",
        "tier": 2,
        "pip_name": "RestrictedPython",
        "import_name": "RestrictedPython",
        "pack": "guard",
        "helpers": ["safe_eval", "SafeCompiled"],
    },
    {
        "name": "memory_profiler",
        "tier": 2,
        "pip_name": "memory_profiler",
        "import_name": "memory_profiler",
        "pack": "guard",
        "helpers": ["profile", "memory_usage", "limit"],
    },
    {
        "name": "rich",
        "tier": 2,
        "pip_name": "rich",
        "import_name": "rich",
        "pack": "print",
        "helpers": ["rich_print", "rich_table", "rich_progress"],
    },
]


def catalog() -> List[Dict[str, Any]]:
    """Return the full library catalog (Tier 1 + Tier 2). Read-only — do not mutate."""
    return list(_TIER_1) + list(_TIER_2)


def get(name: str) -> Dict[str, Any] | None:
    """Look up a single catalog entry by canonical pip name (or alias)."""
    alias = {"pypdf2": "PyPDF2", "dateutil": "python-dateutil"}
    canonical = alias.get(name, name)
    for entry in catalog():
        if entry["name"] == canonical or entry["pip_name"] == name:
            return entry
    return None


def list_tier(tier: int) -> List[Dict[str, Any]]:
    """Return all catalog entries for the given tier."""
    return [e for e in catalog() if e["tier"] == tier]

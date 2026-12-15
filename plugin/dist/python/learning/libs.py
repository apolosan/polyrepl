"""S14 (RF-730..RF-733): the library MANIFEST — what the kernel can import, right now.

Without it the agent learns that `scipy`/`sklearn`/`torch` are missing by crashing on the import, one
turn at a time. The probe answers the question ahead of time with `importlib.util.find_spec` (resolves a
spec; it does NOT import the module) plus `importlib.metadata.version`, and stores the answer in
`.agent/libs.json` with the same discipline as the learning card: atomic, tiny, ASCII, private.

The manifest is ADVISORY, never authoritative: the kernel interpreter may live in a uv content-addressed
environment that is rebuilt between sessions, so every boot re-probes and the recorded `interpreter` is
what makes a vanished wheel explainable instead of mysterious (runbook R2).
"""
from __future__ import annotations

import importlib.metadata as metadata
import importlib.util
import json
import os
import sys
from datetime import datetime, timezone

MANIFEST_VERSION = 1
MAX_MANIFEST_BYTES = 900
MANIFEST_REL = os.path.join(".agent", "libs.json")
PROBE_MAX_AGE_S = 15 * 60

#: The libraries whose presence the agent must be able to assume or rule out. Distribution names differ
#: from import names for two of them; both matter (one for `find_spec`, one for `version`).
CANONICAL_LIBS = (
    "numpy", "scipy", "pandas", "polars", "sklearn", "torch", "tensorflow", "keras",
    "matplotlib", "duckdb", "statsmodels", "sympy", "numba", "pypdf", "langgraph",
)
DISTRIBUTIONS = {"sklearn": "scikit-learn", "pypdf": "pypdf", "langgraph": "langgraph"}


def manifest_path(project_root: str) -> str:
    return os.path.join(os.path.abspath(project_root), MANIFEST_REL)


def _version(dist: str) -> str:
    try:
        return str(metadata.version(dist))
    except Exception:
        return ""


def probe(project_root: str = None) -> dict:
    """Resolve every canonical library without importing any of them."""
    present, absent = [], []
    for name in CANONICAL_LIBS:
        try:
            found = importlib.util.find_spec(name) is not None
        except Exception:
            found = False
        if found:
            present.append({"name": name, "version": _version(DISTRIBUTIONS.get(name, name))})
        else:
            absent.append(name)
    return {
        "v": MANIFEST_VERSION,
        "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "python": "%d.%d.%d" % sys.version_info[:3],
        "interpreter": sys.executable,
        "present": present,
        "absent": absent,
    }


def read_manifest(project_root: str) -> dict:
    """The manifest as written, or None. NEVER raises."""
    try:
        with open(manifest_path(project_root), encoding="ascii") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def write_manifest(project_root: str) -> str:
    """Atomically write the manifest (0600). Returns its path."""
    path = manifest_path(project_root)
    directory = os.path.dirname(path)
    os.makedirs(directory, mode=0o700, exist_ok=True)
    manifest = probe(project_root)
    data = json.dumps(manifest, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
    if len(data.encode("ascii")) > MAX_MANIFEST_BYTES:      # keep the names, drop the versions
        manifest["present"] = [{"name": row["name"], "version": ""} for row in manifest["present"]]
        data = json.dumps(manifest, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
    tmp = f"{path}.tmp.{os.getpid()}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="ascii") as fh:
            fh.write(data)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)
    return path


def probe_if_stale(project_root: str, max_age_s: int = PROBE_MAX_AGE_S) -> str:
    """Refresh only when the manifest is missing or older than `max_age_s` (no churn). Returns the path
    when it wrote, and `""` when the existing manifest was still fresh."""
    path = manifest_path(project_root)
    try:
        age = datetime.now(timezone.utc).timestamp() - os.stat(path).st_mtime
        if age < float(max_age_s):
            return ""
    except OSError:
        pass
    return write_manifest(project_root)


def main(argv=None) -> int:
    """CLI used by the host: `python -m learning.libs --probe --project-root <dir>`."""
    argv = list(sys.argv[1:] if argv is None else argv)
    root = os.environ.get("PYREPL_PROJECT_ROOT") or os.getcwd()
    for i, token in enumerate(argv):
        if token == "--project-root" and i + 1 < len(argv):
            root = argv[i + 1]
    if "--probe" in argv:
        path = write_manifest(root)
        manifest = read_manifest(root)
        print(json.dumps({"manifest": path, "present": len(manifest.get("present") or []),
                          "absent": len(manifest.get("absent") or [])}, sort_keys=True))
        return 0
    print(json.dumps(read_manifest(root) or {}, sort_keys=True))
    return 0


if __name__ == "__main__":  # pragma: no cover - direct script execution
    sys.exit(main())

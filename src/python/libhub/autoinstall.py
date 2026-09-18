"""libhub/autoinstall.py -- RF-901..RF-905 / RNF-901..RNF-903.

SYNCHRONOUS provisioning of the PYREPL interpreter. The user order of 2026-09-16 removed the previous
asynchronous design ("Remova a funcionalidade de instalação assíncrona pois é complicada e indesejável."),
so this module now exposes ONE entry point that runs inline and returns when the work is done:

    install_now(project_root, **injectables) -> summary dict

No detached process, no lock file, no background worker. The caller (the `/polyrepl libraries install`
command, the first-session installer or `python -m libhub autoinstall --install`) waits.

Patterns (Restriction 3 consultation): Facade (one call over plan/installer/overlay), Strategy/Adapter
(uv vs plain pip command builder), Memento (atomic resumable state), Keyed Idempotency (per-package
status), Retry with a bounded breaker, Registry (the target set).
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from .policy import policy as _policy_fn
from .targets import eligible as _eligible
from .targets import target_set as _target_set

STATE_MAX_BYTES = 16_384
ERROR_MAX = 400
MAX_ATTEMPTS = 3
LOG_MAX_BYTES = 65_536
DEFAULT_BUDGET_S = 1_800

STATE_VERSION = 1

_DIR_REL = os.path.join(".agent", "libhub")

Probe = Callable[[str], bool]
Runner = Callable[[List[str], int], Dict[str, Any]]


# --------------------------------------------------------------------------- paths / helpers
def paths(project_root: str) -> Dict[str, str]:
    """Every artifact this feature owns, under `<project>/.agent/libhub/`."""
    base = os.path.join(os.path.abspath(project_root), _DIR_REL)
    return {
        "dir": base,
        "state": os.path.join(base, "autoinstall.json"),
        "log": os.path.join(base, "autoinstall.log"),
        "overlay": os.path.join(base, "autoinstall.requirements.txt"),
        "ready": os.path.join(base, "autoinstall.ready"),
        "pending": os.path.join(base, "pending.requirements.txt"),
    }


def _ensure_dir(root: str) -> str:
    base = paths(root)["dir"]
    os.makedirs(base, mode=0o700, exist_ok=True)
    try:
        os.chmod(base, 0o700)
    except OSError:
        pass
    return base


def _now_iso(ts: Optional[float] = None) -> str:
    return datetime.fromtimestamp(ts if ts is not None else time.time(), timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )


def _write_private(path: str, data: str) -> str:
    """Atomic (tmp + rename) and 0600, like the learning card and the libs manifest."""
    directory = os.path.dirname(path)
    os.makedirs(directory, mode=0o700, exist_ok=True)
    tmp = "%s.tmp.%d" % (path, os.getpid())
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(data)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)
    return path


def _write_private_if_changed(path: str, data: str) -> str:
    """Same as `_write_private` but byte-stable: identical content keeps the old inode/mtime."""
    try:
        with open(path, encoding="utf-8") as fh:
            if fh.read() == data:
                return path
    except OSError:
        pass
    return _write_private(path, data)


def _sanitize(text: str) -> str:
    """One line, bounded: the excerpt is only ever a tool error, never an environment dump."""
    return " ".join(str(text or "").split())[:ERROR_MAX]


# --------------------------------------------------------------------------- probing / planning
def default_probe(import_name: str) -> bool:
    """`find_spec` only -- resolves the spec, never imports the module."""
    import importlib.util

    try:
        return importlib.util.find_spec(import_name) is not None
    except Exception:  # noqa: BLE001 -- a broken package must count as missing, never crash
        return False


def plan(project_root: str, targets: Optional[Iterable[Dict[str, str]]] = None,
         probe: Optional[Probe] = None) -> Dict[str, List[Any]]:
    """Split the target set into what is importable NOW and what is missing (ordered by pip name)."""
    rows = list(targets) if targets is not None else _target_set()
    check = probe or default_probe
    missing: List[Dict[str, str]] = []
    present: List[str] = []
    for row in rows:
        try:
            ok = bool(check(row["import"]))
        except Exception:  # noqa: BLE001
            ok = False
        if ok:
            present.append(row["import"])
        else:
            missing.append(row)
    missing.sort(key=lambda row: row["pip"])
    return {"missing": missing, "present": sorted(present)}


# --------------------------------------------------------------------------- state (Memento)
def empty_state(project_root: str, interpreter: Optional[str] = None) -> Dict[str, Any]:
    return {"v": STATE_VERSION, "ts": _now_iso(), "interpreter": interpreter or sys.executable,
            "packages": {}}


def read_state(project_root: str) -> Dict[str, Any]:
    """The state as written, or an empty skeleton. NEVER raises."""
    try:
        with open(paths(project_root)["state"], encoding="utf-8") as fh:
            data = json.load(fh)
        if not isinstance(data, dict) or not isinstance(data.get("packages"), dict):
            return empty_state(project_root)
        return data
    except Exception:  # noqa: BLE001
        return empty_state(project_root)


def _compact(packages: Dict[str, Any]) -> Dict[str, Any]:
    keep = ("pip", "import", "status", "attempts")
    return {k: {f: (row or {}).get(f, "") for f in keep} for k, row in packages.items()}


def write_state(project_root: str, state: Dict[str, Any]) -> str:
    """Atomic, private and bounded: readable even with every target recorded."""
    state = dict(state or {})
    state.setdefault("v", STATE_VERSION)
    state.setdefault("ts", _now_iso())
    state.setdefault("interpreter", sys.executable)
    packages = state.get("packages") or {}
    payload = json.dumps(state, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
    if len(payload.encode("utf-8")) > STATE_MAX_BYTES:
        slim = dict(state)
        slim["packages"] = _compact(packages)
        payload = json.dumps(slim, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
        if len(payload.encode("utf-8")) > STATE_MAX_BYTES:
            slim["packages"] = {k: {"status": (v or {}).get("status", "pending")}
                                for k, v in packages.items()}
            payload = json.dumps(slim, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
    return _write_private(paths(project_root)["state"], payload)


def summarize(state: Dict[str, Any]) -> Dict[str, int]:
    """Per-status counts (RNF-903 observability)."""
    counts: Dict[str, int] = {"total": 0}
    for row in (state.get("packages") or {}).values():
        status = str((row or {}).get("status") or "pending")
        counts[status] = counts.get(status, 0) + 1
        counts["total"] += 1
    return counts


# --------------------------------------------------------------------------- overlay (persistence)
def build_overlay(project_root: str, pip_names: Iterable[str]) -> str:
    """Write the verified requirements overlay. Byte-stable: identical content is not rewritten."""
    body = "".join("%s\n" % n for n in sorted({str(n).strip() for n in pip_names if str(n).strip()}))
    return _write_private_if_changed(paths(project_root)["overlay"], body)


def mark_ready(project_root: str, verified: bool = True) -> Optional[str]:
    """The boot consumes the overlay ONLY when this marker exists (unverified == inert)."""
    ready = paths(project_root)["ready"]
    if not verified:
        try:
            os.remove(ready)
        except OSError:
            pass
        return None
    return _write_private_if_changed(ready, _now_iso() + "\n")


def is_ready(project_root: str) -> bool:
    return os.path.exists(paths(project_root)["ready"])


def read_overlay(project_root: str) -> Optional[str]:
    """Absolute overlay path when it exists AND is verified, else None."""
    overlay = paths(project_root)["overlay"]
    return overlay if os.path.exists(overlay) and is_ready(project_root) else None


# --------------------------------------------------------------------------- installer (Strategy)
def installer_command(python_exe: str, requirements_path: str, uv_path: Optional[str] = None) -> List[str]:
    """`uv pip install` when uv exists (fast, lock-aware), else the interpreter's own pip."""
    if uv_path:
        return [uv_path, "pip", "install", "--python", python_exe, "--quiet", "-r", requirements_path]
    return [python_exe, "-m", "pip", "install", "--quiet", "-r", requirements_path]


def default_runner(argv: List[str], timeout_s: int) -> Dict[str, Any]:
    """Runs the install command and WAITS for it -- the synchronous contract of RF-901."""
    try:
        proc = subprocess.run(argv, capture_output=True, text=True, timeout=timeout_s)
    except subprocess.TimeoutExpired:
        return {"rc": 124, "stdout": "", "stderr": "install timeout after %ss" % timeout_s}
    except Exception as exc:  # noqa: BLE001
        return {"rc": 125, "stdout": "", "stderr": "%s: %s" % (type(exc).__name__, exc)}
    return {"rc": proc.returncode, "stdout": proc.stdout or "", "stderr": proc.stderr or ""}


def _log(project_root: str, lines: Iterable[str]) -> None:
    body = "".join("%s %s\n" % (_now_iso(), " ".join(str(line).split())) for line in lines)
    log_path = paths(project_root)["log"]
    try:
        if os.path.exists(log_path) and os.path.getsize(log_path) > LOG_MAX_BYTES:
            shutil.copyfile(log_path, log_path + ".1")
            body = ""
        _ensure_dir(project_root)
        with open(log_path, "a", encoding="utf-8") as fh:
            fh.write(body)
        os.chmod(log_path, 0o600)
    except OSError:
        pass


# --------------------------------------------------------------------------- gates
def _gate() -> Optional[str]:
    """`None` when installation is allowed, else the action that explains the refusal."""
    pol = _policy_fn()
    if not pol["enabled"] or pol["policy"] == "off" or os.environ.get("PYREPL_LIBHUB_AUTOINSTALL", "1") == "0":
        return "disabled"
    if pol["hermetic"]:
        return "hermetic"
    return None


# --------------------------------------------------------------------------- facade
def _record(state: Dict[str, Any], row: Dict[str, str], status: str, *, error: str = "",
            ts: Optional[float] = None) -> None:
    packages = state.setdefault("packages", {})
    previous = packages.get(row["pip"]) or {}
    attempts = int(previous.get("attempts") or 0) + (1 if status in ("installed", "failed") else 0)
    packages[row["pip"]] = {
        "pip": row["pip"], "import": row["import"], "status": status, "attempts": attempts,
        "version": str(previous.get("version") or ""), "updated_at": _now_iso(ts),
        "error": _sanitize(error),
    }


def _emit(on_event: Optional[Callable[[Dict[str, Any]], None]], payload: Dict[str, Any]) -> None:
    """Best-effort progress notification: a broken listener must never break the install (RNF-1004)."""
    if on_event is None:
        return
    try:
        on_event(payload)
    except Exception:  # noqa: BLE001
        pass


def _empty_summary(action: str, project_root: str) -> Dict[str, Any]:
    return {"action": action, "installed": [], "failed": [], "deferred": [], "already_present": [],
            "overlay_ready": is_ready(project_root)}


def install_now(project_root: str, runner: Optional[Runner] = None, probe: Optional[Probe] = None,
                now: Optional[Callable[[], float]] = None,
                targets: Optional[Iterable[Dict[str, str]]] = None,
                budget_s: Optional[int] = None,
                refresh_manifest: Optional[Callable[[str], bool]] = None,
                on_event: Optional[Callable[[Dict[str, Any]], None]] = None,
                minor: Optional[str] = None) -> Dict[str, Any]:
    """Install every missing target INLINE and return the summary. The caller waits (RF-901)."""
    refusal = _gate()
    if refusal:
        _emit(on_event, {"event": "done", "action": refusal})
        return _empty_summary(refusal, project_root)
    clock = now or time.time
    started = clock()
    rows = list(targets) if targets is not None else _target_set()
    check = probe or default_probe
    state = read_state(project_root)
    state["ts"] = _now_iso(started)
    state["interpreter"] = sys.executable

    if os.environ.get("PYREPL_LIBHUB_AUTOINSTALL_DRYRUN", "0") == "1":
        planned = plan(project_root, targets=rows, probe=check)
        out = _empty_summary("dry_run", project_root)
        out["missing"] = [row["pip"] for row in planned["missing"]]
        return out

    pol = _policy_fn()
    timeout_s = int(pol.get("timeout") or 120)
    budget = DEFAULT_BUDGET_S if budget_s is None else int(budget_s)

    already: List[str] = []
    missing: List[Dict[str, str]] = []
    deferred: List[str] = []
    for row in rows:
        if _probe_ok(check, row):
            _record(state, row, "installed", ts=started)
            already.append(row["pip"])
            continue
        previous = state["packages"].get(row["pip"]) or {}
        if previous.get("status") == "deferred" or int(previous.get("attempts") or 0) >= MAX_ATTEMPTS:
            _record(state, row, "deferred", error=str(previous.get("error") or ""), ts=started)
            deferred.append(row["pip"])
            continue
        missing.append(row)
    already.sort()
    deferred.sort()
    write_state(project_root, state)
    _emit(on_event, {"event": "plan", "total": len(rows), "missing": len(missing),
                     "present": len(already), "deferred": len(deferred)})

    if budget <= 0:
        for row in missing:
            _record(state, row, "pending", ts=started)
        write_state(project_root, state)
        out = _empty_summary("budget_exhausted", project_root)
        out["already_present"] = already
        out["deferred"] = deferred
        return out

    installed: List[str] = []
    failed: List[str] = []
    if missing:
        installed, failed = _install(project_root, missing, state, runner=runner, timeout_s=timeout_s,
                                     check=check, started=started, on_event=on_event, total=len(rows))
    verified = [row["pip"] for row in rows if _probe_ok(check, row)]
    if verified:
        build_overlay(project_root, verified)
        # RF-1014: the gate counts only ABI-ELIGIBLE targets. A target upstream cannot ship for this
        # CPython minor (e.g. tensorflow on cp314) is not "unverified" -- it is out of scope here, and
        # letting it veto the whole overlay is what made provisioning permanently invisible.
        verified_set = set(verified)
        gate = [row for row in _eligible(rows, minor)]
        mark_ready(project_root, verified=all(row["pip"] in verified_set for row in gate))
    write_state(project_root, state)

    # A package that reached the breaker on THIS run is deferred, not failed: the state is authoritative.
    breaker = [pip for pip in failed if (state["packages"].get(pip) or {}).get("status") == "deferred"]
    failed = [pip for pip in failed if pip not in set(breaker)]
    deferred = sorted(set(deferred) | set(breaker))

    if (installed or (missing and not failed)) and refresh_manifest is not None:
        try:
            refresh_manifest(project_root)
        except Exception:  # noqa: BLE001 -- advisory only
            pass

    out = _empty_summary("completed" if installed else "up_to_date", project_root)
    out["installed"] = sorted(installed)
    out["failed"] = sorted(failed)
    out["deferred"] = deferred
    out["already_present"] = already
    _emit(on_event, {"event": "done", "action": out["action"], "installed": sorted(installed),
                     "failed": sorted(failed), "total": len(rows)})
    return out


def _probe_ok(check: Probe, row: Dict[str, str]) -> bool:
    try:
        return bool(check(row["import"]))
    except Exception:  # noqa: BLE001
        return False


def _install(project_root: str, missing: List[Dict[str, str]], state: Dict[str, Any], *,
             runner: Optional[Runner], timeout_s: int, check: Probe, started: float,
             on_event: Optional[Callable[[Dict[str, Any]], None]] = None, total: int = 0
             ) -> Tuple[List[str], List[str]]:
    """One batched command first (bounded cost); on failure, per-package attribution."""
    run = runner or default_runner
    pending_path = paths(project_root)["pending"]
    _ensure_dir(project_root)
    _write_private(pending_path, "".join("%s\n" % row["pip"] for row in missing))
    for row in missing:
        _record(state, row, "installing", ts=started)
        _emit(on_event, {"event": "package", "pip": row["pip"], "status": "installing",
                         "done": state["packages"][row["pip"]]["attempts"], "total": total})
    write_state(project_root, state)

    argv = installer_command(sys.executable, pending_path, uv_path=shutil.which("uv"))
    outcome = run(argv, timeout_s)
    installed: List[str] = []
    failed: List[str] = []
    if outcome.get("rc") == 0:
        for row in missing:
            _record(state, row, "installed", ts=started)
            installed.append(row["pip"])
            _emit(on_event, {"event": "package", "pip": row["pip"], "status": "installed",
                             "done": len(installed), "total": total})
    else:
        reason = _sanitize(outcome.get("stderr") or outcome.get("stdout") or "install failed")
        for row in missing:
            single_path = _write_private(pending_path.replace(".txt", ".%s.txt" % row["pip"]),
                                         "%s\n" % row["pip"])
            one = run(installer_command(sys.executable, single_path, uv_path=shutil.which("uv")), timeout_s)
            if one.get("rc") == 0:
                _record(state, row, "installed", ts=started)
                installed.append(row["pip"])
                _emit(on_event, {"event": "package", "pip": row["pip"], "status": "installed",
                                 "done": len(installed), "total": total})
                continue
            attempts = int((state["packages"].get(row["pip"]) or {}).get("attempts") or 0) + 1
            final_status = "deferred" if attempts >= MAX_ATTEMPTS else "failed"
            _record(state, row, final_status, error=one.get("stderr") or reason, ts=started)
            failed.append(row["pip"])
            _emit(on_event, {"event": "package", "pip": row["pip"], "status": final_status,
                             "done": len(installed) + len(failed), "total": total})
    write_state(project_root, state)
    _log(project_root, ["%s %s" % (row["pip"], state["packages"][row["pip"]]["status"]) for row in missing])
    return installed, failed

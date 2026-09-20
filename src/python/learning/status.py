"""RF-610..RF-613: the learning STATUS CARD — the single data source of the [LEARNING] envelope
section.

The card is a small, atomic, private JSON file written at the END of every terminal consolidation
path (ok / insufficient samples / cooldown / locked / error). It exists so the agent always has a
brief but elucidative window into the unsupervised learner: how many samples it has seen, whether
the non-negotiable MIN_PATTERN_SAMPLES gate is open, what it found, WHICH generalized behaviors
already exist (the reuse surface) and what it is proposing right now.

Invariants:
  * derived data only — never a dependency of the pipeline (a missing/corrupt card is rebuilt, it
    never aborts consolidation);
  * no raw code, no prompt, no paths, ASCII only (it is embedded in the envelope, and U+2028/U+2029
    in envelope-bound text is a project pitfall);
  * bounded: <= MAX_CARD_BYTES, top skills and proposals capped and ordered by proven support.
"""
from __future__ import annotations

import json
import os
import re
import time
from datetime import datetime, timezone

from . import config
from .store import Store

CARD_VERSION = 1
CARD_NAME = "status.json"
MAX_CARD_BYTES = 900
MAX_TOP_SKILLS = 3
MAX_PROACTIVE = 1
MAX_LABEL_CHARS = 48
# RF-GATE-DIAGNOSIS: the diagnosis is bounded like every other card field — the envelope is charged
# per byte, so the shortlist is capped and each label is truncated (audit F-07).
MAX_BLOCKED_GATES = 6
MAX_NEAR_MISSES = 5
MAX_PARAM_CHARS = 24
MAX_PARAMS = 4


def card_path(project_root: str) -> str:
    """Absolute path of the card inside the project's private learning directory."""
    return os.path.join(config.learning_dir(project_root), CARD_NAME)


def read_card(project_root: str):
    """The card as written, or None. NEVER raises: the envelope must degrade to "no section"."""
    try:
        with open(card_path(project_root), encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _ascii(text: str, limit: int) -> str:
    clean = re.sub(r"[^\x20-\x7e]", "", str(text or "")).strip()
    return clean[:limit]


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9_]", "", str(text or "").lower())[:64]


def _params_for(project_root: str, slug: str) -> list:
    """Parameter names of a generated skill, read from its sidecar; [] when unavailable."""
    import glob

    candidates = []
    try:
        from . import skills as _skills

        try:
            candidates.append(os.path.join(_skills._skills_dir(project_root), slug + ".json"))
        except Exception:
            pass
    except Exception:
        pass
    try:
        base = config.learning_dir(project_root)
        candidates.append(os.path.join(base, "skills", slug + ".json"))
        candidates.extend(glob.glob(os.path.join(base, "**", slug + ".json"), recursive=True))
    except Exception:
        pass
    for path in candidates:
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
            params = data.get("params") or data.get("arguments") or []
            if not isinstance(params, (list, tuple)):
                params = list(params) if isinstance(params, dict) else []
            return [_ascii(p, MAX_PARAM_CHARS) for p in list(params)[:MAX_PARAMS] if _ascii(p, 8)]
        except Exception:
            continue
    return []


def _healthy(row) -> bool:
    return bool(row.get("promoted")) and not row.get("superseded_by") and not row.get("demoted")


def _miss_row(miss) -> dict:
    """One bounded, ASCII near-miss row: what to fix, not just that something failed."""
    miss = miss if isinstance(miss, dict) else {}
    return {"gate": _ascii(miss.get("gate") or "?", 24),
            "gap": round(float(miss.get("gap") or 0.0), 4),
            "value": round(float(miss.get("value") or 0.0), 4),
            "threshold": round(float(miss.get("threshold") or 0.0), 4),
            "size": int(miss.get("size") or 0),
            "label": _ascii(miss.get("label") or "", MAX_LABEL_CHARS)}


def build_card(project_root: str, report: dict = None, duration_ms: int = 0) -> dict:
    """Assemble the card from the report of the run that just finished plus the live store."""
    report = report or {}
    store = Store(project_root)
    try:
        turns = int(report.get("turns") or store.count_turns())
        clusters = int(report.get("clusters") or store.count_clusters())
        rows = sorted(store.skill_rows(), key=lambda r: int(r.get("support_runs") or 0), reverse=True)
        healthy = [r for r in rows if _healthy(r)]
        # S4 (failsafe F-01): a report that says NOTHING about proposals must NOT erase the pending
        # ones — the card is evidence about the learner, and a bundle import is not evidence about
        # candidates. Only an explicit `proactive_candidates` list replaces them.
        incoming = report.get("proactive_candidates")
        if incoming is None:
            previous = read_card(project_root) or {}
            candidates = list(previous.get("proactive") or [])
            preserved_candidates = int(previous.get("candidates") or 0)
        else:
            candidates = list(incoming)
            preserved_candidates = len(candidates)
        # RF-GATE-DIAGNOSIS (audit F-07): `candidates=0` had four distinct causes and the card
        # rendered all four identically. The named gate (F-02) now reaches the operator, and it
        # follows the same silence rule as the candidates themselves (S4): a report that says
        # nothing about gates must not erase the previous diagnosis.
        incoming_blocked = report.get("blocked_by_gate")
        incoming_misses = report.get("near_misses")
        if incoming_blocked is None and incoming_misses is None:
            previous = read_card(project_root) or {}
            blocked_by_gate = dict(previous.get("blocked_by_gate") or {})
            near_misses = list(previous.get("near_misses") or [])
        else:
            blocked_by_gate = dict(incoming_blocked or {})
            near_misses = list(incoming_misses or [])
        status = report.get("status") or "unknown"
        if report.get("reason") == "insufficient_samples" or status == "insufficient_samples":
            last_status = "samples_insufficient"
        else:
            last_status = _ascii(status, 24) or "unknown"
        top = []
        for row in (healthy or rows)[:MAX_TOP_SKILLS]:
            slug = _slug(row.get("slug"))
            if not slug:
                continue
            top.append({"slug": slug, "params": _params_for(project_root, slug),
                        "support_runs": int(row.get("support_runs") or 0),
                        "promoted": 1 if row.get("promoted") else 0})
        proactive = []
        for cand in list(candidates)[:MAX_PROACTIVE]:
            if isinstance(cand, dict):
                label = cand.get("label") or cand.get("signature") or cand.get("sig") or ""
                sig = cand.get("signature") or cand.get("sig") or ""
            else:
                label, sig = cand, cand
            label = _ascii(label, MAX_LABEL_CHARS)
            if label:
                proactive.append({"sig": _ascii(sig, MAX_LABEL_CHARS), "label": label})
        return {
            "v": CARD_VERSION,
            "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "turns": turns,
            "min_samples": int(config.MIN_PATTERN_SAMPLES),
            "detection": "open" if turns >= int(config.MIN_PATTERN_SAMPLES) else "waiting",
            "clusters": clusters,
            "candidates": preserved_candidates if incoming is None else len(candidates),
            "skills": {
                "total": len(rows),
                "healthy": len(healthy),
                "reused": int(report.get("skills_reused") or 0),
                "created": int(report.get("skills_created") or 0),
            },
            "last": {"status": last_status, "k": clusters, "ms": int(duration_ms or 0)},
            "top": top,
            "proactive": proactive,
            "blocked_by_gate": {_ascii(str(k), 24): int(v) for k, v in
                                list(blocked_by_gate.items())[:MAX_BLOCKED_GATES]},
            "near_misses": [_miss_row(m) for m in near_misses[:MAX_NEAR_MISSES]],
        }
    finally:
        try:
            store.close()
        except Exception:
            pass


def write_card(project_root: str, report: dict = None, duration_ms: int = 0) -> str:
    """Atomically write the card (0600) and return its path. Never raises, never leaves a tmp file."""
    path = card_path(project_root)
    try:
        directory = config.learning_dir(project_root)
        os.makedirs(directory, mode=0o700, exist_ok=True)
        card = build_card(project_root, report, duration_ms)
        while True:
            data = json.dumps(card, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
            if len(data.encode("ascii")) <= MAX_CARD_BYTES:
                break
            if card.get("top"):
                card["top"] = card["top"][:-1]
            elif card.get("proactive"):
                card["proactive"] = []
            else:
                card.pop("proactive", None)
                data = json.dumps(card, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
                break
        if _same_card(read_card(project_root), card):
            return path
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
    except Exception:
        return ""


def _same_card(left, right) -> bool:
    """True when two cards differ only by their timestamps (S4/RF-718: no churn in a versioned repo)."""
    if not isinstance(left, dict) or not isinstance(right, dict):
        return False
    def strip(card):
        out = {k: v for k, v in card.items() if k != "ts"}
        if isinstance(out.get("last"), dict):
            out["last"] = {k: v for k, v in out["last"].items() if k not in ("ms",)}
        return json.dumps(out, sort_keys=True)
    return strip(left) == strip(right)


def refresh_card(project_root: str, reason: str = "refresh", duration_ms: int = 0) -> str:
    """S4: rebuild the card from the store while PRESERVING pending proposals; write only on change."""
    return write_card(project_root, {"status": reason}, duration_ms)

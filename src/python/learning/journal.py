"""S17 (RF-699..RF-700): the Python side of the learning journal.

The bundle sync and the surface mark run in a DETACHED interpreter, so they cannot use the host's
journal helper — they write their own events into the same file (`<project>/.agent/events.log`), with a
shape the host's `readEvents()` parses. Observability is fire-and-forget by contract: it returns False
on any problem and never raises into the pipeline it is observing.
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone

JOURNAL_REL = ".agent/events.log"
MAX_EVENT_BYTES = 300
MAX_TEXT = 64
_EVENT_RE = re.compile(r"^[a-z_]{3,32}$")
_NUMERIC_FIELDS = ("imported", "exported", "skipped", "rejected")


def _ascii(value, limit: int = MAX_TEXT) -> str:
    return re.sub(r"[^\x20-\x7e]", "", str(value if value is not None else ""))[:limit]


def journal_path(project_root: str) -> str:
    return os.path.join(os.path.abspath(project_root), JOURNAL_REL)


def append_event(project_root: str, event: str, **fields) -> bool:
    """Append one bounded ASCII event. Never raises; returns False when it cannot record."""
    try:
        if not _EVENT_RE.match(str(event or "")):
            return False
        entry = {"event": str(event), "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
        for key, value in fields.items():
            if not re.match(r"^[a-z_]{2,24}$", str(key)):
                continue
            if key in _NUMERIC_FIELDS:
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    continue
                entry[key] = int(value)
            else:
                text = _ascii(value)
                if text:
                    entry[key] = text
        line = json.dumps(entry, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
        while len(line.encode("ascii")) > MAX_EVENT_BYTES and len(entry) > 3:
            removable = [k for k in entry if k not in ("event", "ts", "outcome")]
            if not removable:
                break
            entry.pop(removable[-1])
            line = json.dumps(entry, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
        if len(line.encode("ascii")) > MAX_EVENT_BYTES:
            return False
        path = journal_path(project_root)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "a", encoding="ascii") as fh:
            fh.write(line + "\n")
        return True
    except Exception:
        return False

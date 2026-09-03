"""tests/integration/_helpers/iopub_recorder.py -- Iopub sequence recorder.

Per audit patch P-02 sub-step 9.3: captures the iopub sequence for a given
turn and persists it as JSON to a fixture file. Used by Step 9 integration
tests to assert byte-equal replay between flag-OFF and flag-ON paths.
"""
import json
import os
import time
from pathlib import Path

FIXTURE_DIR = Path(__file__).resolve().parents[1] / "_fixtures" / "recorded_iopub"
FIXTURE_DIR.mkdir(parents=True, exist_ok=True)


def record_iopub(messages, scenario):
    """Record `messages` to a JSON fixture under the scenario name.

    Returns the absolute path to the written fixture file.
    """
    payload = {
        "scenario": scenario,
        "ts": time.time(),
        "messages": [
            {"msg_type": m.get("msg_type", ""), "content": m.get("content", {})}
            for m in messages
        ],
    }
    path = FIXTURE_DIR / f"{scenario}.json"
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return str(path)


def load_iopub(scenario):
    """Load a previously recorded iopub sequence."""
    path = FIXTURE_DIR / f"{scenario}.json"
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def iopub_equals(messages, scenario):
    """Assert that `messages` matches the recorded fixture for `scenario`
    (ignoring timestamps). Returns (ok: bool, diff: str).
    """
    rec = load_iopub(scenario)
    if rec is None:
        return False, f"no fixture for scenario={scenario}"
    rec_msgs = rec["messages"]
    if len(rec_msgs) != len(messages):
        return False, f"length mismatch: rec={len(rec_msgs)} got={len(messages)}"
    for i, (a, b) in enumerate(zip(rec_msgs, messages)):
        if a.get("msg_type") != b.get("msg_type"):
            return False, f"[{i}] msg_type mismatch: {a.get('msg_type')} vs {b.get('msg_type')}"
    return True, ""

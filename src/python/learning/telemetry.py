"""RF-530 / RNF-522: append-only telemetry (one JSON object per line, crash tolerant)."""
import json
import os

ROTATE_SUFFIX = ".1"


def append(path: str, record: dict) -> bool:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, sort_keys=True) + "\n")
    return True


def read_all(path: str) -> list:
    """Malformed lines are skipped and never abort the scan (forward compatibility)."""
    if not os.path.exists(path):
        return []
    out = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except (ValueError, TypeError):
                continue
            if isinstance(obj, dict):
                out.append(obj)
    return out


def rotate(path: str, max_bytes: int) -> bool:
    """Bounds the active file: the oversized file becomes `<path>.1` and the active one restarts."""
    if not os.path.exists(path) or os.path.getsize(path) <= max_bytes:
        return False
    os.replace(path, path + ROTATE_SUFFIX)
    open(path, "w", encoding="utf-8").close()  # the active file continues, bounded
    return True

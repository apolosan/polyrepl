"""pyrepl tabular data helpers — pandas-like surface using stdlib (RF-97).

Compressed API (save tokens vs. raw pandas):
  data.read_csv(path)              → list[dict] (header → row dicts)
  data.read_json(path)             → object (parsed JSON)
  data.write_csv(path, rows)      → writes header + rows
  data.write_json(path, obj)       → writes JSON with indent=2
  data.select(rows, cols)          → projects columns
  data.where(rows, predicate)      → filters rows
  data.group_by(rows, key)         → {key: [rows]}
  data.aggregate(rows, key, fn)    → {key: aggregated}
  data.sort_by(rows, key)          → sorted rows
  data.head(rows, n=10)            → first n
  data.tail(rows, n=10)            → last n
  data.unique(rows, key)           → list of distinct values
  data.count_by(rows, key)         → {key: count}
"""
from __future__ import annotations
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Callable


def read_csv(path: str | Path) -> list[dict]:
    return list(csv.DictReader(open(path, newline="", encoding="utf-8")))


def write_csv(path: str | Path, rows: list[dict]) -> None:
    if not rows:
        Path(path).write_text("")
        return
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


def read_json(path: str | Path) -> Any:
    return json.loads(Path(path).read_text())


def write_json(path: str | Path, obj: Any) -> None:
    Path(path).write_text(json.dumps(obj, indent=2))


def select(rows: list[dict], cols: list[str]) -> list[dict]:
    return [{c: r.get(c) for c in cols} for r in rows]


def where(rows: list[dict], predicate: Callable[[dict], bool]) -> list[dict]:
    return [r for r in rows if predicate(r)]


def group_by(rows: list[dict], key: str) -> dict:
    out: dict = defaultdict(list)
    for r in rows:
        out[r[key]].append(r)
    return dict(out)


def aggregate(rows: list[dict], key: str, fn: Callable) -> dict:
    return {k: fn(v) for k, v in group_by(rows, key).items()}


def sort_by(rows: list[dict], key: str, reverse: bool = False) -> list[dict]:
    return sorted(rows, key=lambda r: r.get(key, ""), reverse=reverse)


def head(rows: list[dict], n: int = 10) -> list[dict]:
    return rows[:n]


def tail(rows: list[dict], n: int = 10) -> list[dict]:
    return rows[-n:]


def unique(rows: list[dict], key: str) -> list:
    seen: list = []
    for r in rows:
        v = r.get(key)
        if v not in seen:
            seen.append(v)
    return seen


def count_by(rows: list[dict], key: str) -> dict:
    return dict(Counter(r.get(key) for r in rows))

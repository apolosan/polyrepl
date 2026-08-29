"""pyrepl statistical helpers — stdlib only (RF-97).

Compressed API (vs. scipy/numpy):
  stats.mean(xs)        → arithmetic mean (None on empty)
  stats.median(xs)      → middle value (sorted)
  stats.stdev(xs)       → sample stdev (n-1); None on <2 items
  stats.variance(xs)    → sample variance
  stats.percentile(xs,p)→ linear-interpolated percentile (0..100)
  stats.quantile(xs,q)  → same as percentile(q*100)
  stats.summary(xs)     → {n, min, max, mean, median, stdev, sum}
  stats.zscore(xs)      → list of (x - mean) / stdev
  stats.normalize(xs)   → list of (x - min) / (max - min)
  stats.correl(xs, ys)  → Pearson correlation coefficient
  stats.histogram(xs, bins=10) → [(lo, hi, count)] equal-width bins
"""
from __future__ import annotations
import math
from typing import Sequence


def mean(xs: Sequence[float]) -> float | None:
    xs = list(xs)
    return sum(xs) / len(xs) if xs else None


def median(xs: Sequence[float]) -> float | None:
    xs = sorted(xs)
    n = len(xs)
    if n == 0:
        return None
    return (xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2)


def variance(xs: Sequence[float]) -> float | None:
    xs = list(xs)
    if len(xs) < 2:
        return None
    m = sum(xs) / len(xs)
    return sum((x - m) ** 2 for x in xs) / (len(xs) - 1)


def stdev(xs: Sequence[float]) -> float | None:
    v = variance(xs)
    return math.sqrt(v) if v is not None else None


def percentile(xs: Sequence[float], p: float) -> float | None:
    xs = sorted(xs)
    n = len(xs)
    if n == 0:
        return None
    k = (n - 1) * (p / 100)
    f = math.floor(k)
    c = math.ceil(k)
    return xs[f] if f == c else xs[f] + (xs[c] - xs[f]) * (k - f)


def quantile(xs: Sequence[float], q: float) -> float | None:
    return percentile(xs, q * 100)


def summary(xs: Sequence[float]) -> dict:
    xs = list(xs)
    if not xs:
        return {"n": 0}
    return {
        "n": len(xs),
        "min": min(xs),
        "max": max(xs),
        "sum": sum(xs),
        "mean": mean(xs),
        "median": median(xs),
        "stdev": stdev(xs),
    }


def zscore(xs: Sequence[float]) -> list[float]:
    xs = list(xs)
    m = mean(xs)
    s = stdev(xs)
    if m is None or s is None or s == 0:
        return [0.0] * len(xs)
    return [(x - m) / s for x in xs]


def normalize(xs: Sequence[float]) -> list[float]:
    xs = list(xs)
    if not xs:
        return []
    lo, hi = min(xs), max(xs)
    if hi == lo:
        return [0.5] * len(xs)
    return [(x - lo) / (hi - lo) for x in xs]


def correl(xs: Sequence[float], ys: Sequence[float]) -> float | None:
    if len(xs) != len(ys) or len(xs) < 2:
        return None
    mx, my = mean(xs), mean(ys)
    if mx is None or my is None:
        return None
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    dx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    dy = math.sqrt(sum((y - my) ** 2 for y in ys))
    return num / (dx * dy) if dx and dy else None


def histogram(xs: Sequence[float], bins: int = 10) -> list[tuple[float, float, int]]:
    xs = list(xs)
    if not xs:
        return []
    lo, hi = min(xs), max(xs)
    if hi == lo:
        return [(lo, hi, len(xs))]
    step = (hi - lo) / bins
    counts = [0] * bins
    for x in xs:
        idx = min(int((x - lo) / step), bins - 1)
        counts[idx] += 1
    return [(lo + i * step, lo + (i + 1) * step, c) for i, c in enumerate(counts)]

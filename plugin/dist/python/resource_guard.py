"""src/python/resource_guard.py -- Adaptive resource guard (RF-306)."""
import ast
from dataclasses import dataclass
from typing import Optional


@dataclass
class ResourceBudget:
    """Per Section 11.2 of the plan: timeout_s, mem_mb, max_iter."""
    timeout_s: float
    mem_mb: int
    max_iter: Optional[int]


# Known heavy calls and their typical memory footprint (in MB)
_HEAVY_MEM = {
    "read_csv": 512,
    "read_parquet": 1024,
    "load": 1024,
    "fit": 2048,
    "train": 4096,
    "to_csv": 256,
    "read_json": 256,
}


def _count_lines(code: str) -> int:
    return max(1, len(code.splitlines()))


def _detect_heavy_max_mem_mb(tree: ast.AST) -> int:
    """Return the highest memory estimate for any heavy call in the tree."""
    max_mem = 0
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            attr = node.func.attr
            if attr in _HEAVY_MEM:
                max_mem = max(max_mem, _HEAVY_MEM[attr])
    return max_mem


def _detect_for_range_max_iter(tree: ast.AST) -> Optional[int]:
    """If a for-loop iterates range(N) with a literal N, return N as max_iter."""
    for node in ast.walk(tree):
        if isinstance(node, ast.For):
            iter_node = node.iter
            if isinstance(iter_node, ast.Call) and isinstance(iter_node.func, ast.Name) and iter_node.func.id == "range":
                if iter_node.args and isinstance(iter_node.args[0], ast.Constant) and isinstance(iter_node.args[0].value, int):
                    return iter_node.args[0].value
    return None


def compute(code: str, intent) -> ResourceBudget:
    """Compute a ResourceBudget from the code shape and intent.

    RNF-31: deterministic. RNF-32: never raises. Returns a sane default on
    syntax error.
    """
    # Base timeout scales with line count
    lines = _count_lines(code)
    base_timeout = max(1.0, min(30.0, lines * 0.1 + 2.0))

    # Intent base timeouts (seconds) -- per-intent floor before line boost.
    intent_base = {
        "STREAMING_LONG": 60.0,
        "ASYNC_CONCURRENT": 30.0,
        "INTERACTIVE_QUERY": 30.0,
        "SYNC_IO": 10.0,
        "MULTI_STEP": 10.0,
        "SIDE_EFFECT_ONLY": 5.0,
        "IMPORT_ONLY": 5.0,
        "SYNC_COMPUTE": 5.0,
    }.get(intent.name if hasattr(intent, "name") else str(intent), 5.0)

    # Per-line boost on top of the intent base.
    timeout_s = intent_base + (lines * 0.5)

    # Memory
    try:
        tree = ast.parse(code) if code and code.strip() else None
    except (SyntaxError, ValueError):
        tree = None

    mem_mb = 256  # baseline
    if tree is not None:
        heavy_mem = _detect_heavy_max_mem_mb(tree)
        if heavy_mem > mem_mb:
            mem_mb = heavy_mem

    # Max iter
    max_iter = None
    if tree is not None:
        max_iter = _detect_for_range_max_iter(tree)

    return ResourceBudget(timeout_s=timeout_s, mem_mb=mem_mb, max_iter=max_iter)

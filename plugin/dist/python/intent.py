"""src/python/intent.py -- AST-based Intent classifier (RF-300 + RNF-31 + RNF-32).

Pure stdlib ast; zero external dependencies. See
docs/EXECUCAO_INTELIGENTE_PYREPL_PLANO.md (Section 6 Step 2 + Section 11.2).

RNF-31 (determinism): same input bytes -> same output. No randomness, no I/O.
RNF-32 (fail-fast graceful): syntax error -> Intent.SYNC_COMPUTE (safe default).
RF-300 (eight mutually-exclusive Intent values).
"""
import ast
from enum import Enum


class Intent(Enum):
    """Per Section 11.2 of the plan: 8 mutually exclusive intent values.

    Emitted by `classify(code)` and consumed by the strategy router (Step 4)
    to choose the execution mode (sync, async, streamed, advisory-only, ...).
    """
    SYNC_COMPUTE = "SYNC_COMPUTE"
    SYNC_IO = "SYNC_IO"
    ASYNC_CONCURRENT = "ASYNC_CONCURRENT"
    STREAMING_LONG = "STREAMING_LONG"
    INTERACTIVE_QUERY = "INTERACTIVE_QUERY"
    IMPORT_ONLY = "IMPORT_ONLY"
    SIDE_EFFECT_ONLY = "SIDE_EFFECT_ONLY"
    MULTI_STEP = "MULTI_STEP"


# Known sync-IO call patterns (functions and attribute names that block on I/O).
_SYNC_IO_NAMES = frozenset({"open", "requests", "urllib", "http"})  # print/input have their own branches
_SYNC_IO_ATTRS = frozenset({"read", "write", "send", "recv", "connect", "get", "post", "request", "open"})

# Known long-running call patterns (sleep, wait, join, etc. -- the user
# typically expects a streaming execution mode for these).
_LONG_NAMES = frozenset({"sleep", "wait", "join", "waitKey"})
_LONG_ATTRS = frozenset({"sleep", "wait", "join", "waitKey"})


def _call_targets(node: ast.Call):
    """Yield (name, attr) pairs for a Call node.

    `name` is the function name if the call is a bare Name (e.g. `print(...)`);
    `attr` is the attribute name if the call is an Attribute (e.g.
    `time.sleep(...)`). Either may be None.
    """
    func = node.func
    if isinstance(func, ast.Name):
        yield func.id, None
    elif isinstance(func, ast.Attribute):
        yield None, func.attr


def classify(code: str) -> Intent:
    """Classify a Python code snippet into one of 8 Intent values.

    RNF-31: deterministic -- same input bytes -> same output. No I/O, no RNG.
    RNF-32: fail-fast graceful -- syntax error or empty code -> SYNC_COMPUTE.
    RF-300: covers 8 Intent values via stdlib ast walk + decision tree.

    Decision tree (most specific -> most general):
      1. async def or yield   -> ASYNC_CONCURRENT
      2. input()              -> INTERACTIVE_QUERY
      3. sleep/wait/join      -> STREAMING_LONG
      4. open/read/write/...  -> SYNC_IO
      5. import only (no def/print/loop) -> IMPORT_ONLY
      6. loop with output    -> STREAMING_LONG
      7. def or class         -> MULTI_STEP
      8. print() only         -> SIDE_EFFECT_ONLY
      9. default              -> SYNC_COMPUTE
    """
    if not code or not code.strip():
        return Intent.SYNC_COMPUTE

    try:
        tree = ast.parse(code)
    except SyntaxError:
        return Intent.SYNC_COMPUTE

    has_import = False
    has_async_def = False
    has_yield = False
    has_def = False
    has_class = False
    has_input = False
    has_print = False
    has_io = False
    has_long = False
    has_loop = False

    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            has_import = True
        elif isinstance(node, ast.AsyncFunctionDef):
            has_async_def = True
        elif isinstance(node, ast.FunctionDef):
            has_def = True
        elif isinstance(node, ast.ClassDef):
            has_class = True
        elif isinstance(node, (ast.Yield, ast.YieldFrom)):
            has_yield = True
        elif isinstance(node, (ast.For, ast.AsyncFor, ast.While)):
            has_loop = True
        elif isinstance(node, ast.Call):
            for name, attr in _call_targets(node):
                if name == "input" or attr == "input":
                    has_input = True
                if name == "print" or attr == "print":
                    has_print = True
                if (name in _SYNC_IO_NAMES) or (attr in _SYNC_IO_ATTRS):
                    has_io = True
                if (name in _LONG_NAMES) or (attr in _LONG_ATTRS):
                    has_long = True

    # Decision tree (ordered from most specific to most general).
    if has_async_def or has_yield:
        return Intent.ASYNC_CONCURRENT
    if has_input:
        return Intent.INTERACTIVE_QUERY
    if has_long:
        return Intent.STREAMING_LONG
    if has_io:
        return Intent.SYNC_IO
    if has_import and not (has_def or has_class or has_print or has_loop):
        return Intent.IMPORT_ONLY
    if has_loop and has_print:
        return Intent.STREAMING_LONG
    if has_def or has_class:
        return Intent.MULTI_STEP
    if has_print:
        return Intent.SIDE_EFFECT_ONLY
    return Intent.SYNC_COMPUTE


if __name__ == "__main__":
    # Self-check (informational, not a test). Run: python src/python/intent.py
    print("Intent values:")
    for v in Intent:
        print(f"  {v.name} = {v.value}")
    print()
    samples = [
        ("", Intent.SYNC_COMPUTE),
        ("import os", Intent.IMPORT_ONLY),
        ("async def f(): pass", Intent.ASYNC_CONCURRENT),
        ("f = open('/tmp/x')", Intent.SYNC_IO),
        ("import time; time.sleep(60)", Intent.STREAMING_LONG),
        ("input('x')", Intent.INTERACTIVE_QUERY),
        ("def f(): pass", Intent.MULTI_STEP),
        ("print('x')", Intent.SIDE_EFFECT_ONLY),
    ]
    for code, expected in samples:
        actual = classify(code)
        status = "OK" if actual == expected else "FAIL"
        print(f"  [{status}] classify({code!r}) -> {actual.name} (expected {expected.name})")

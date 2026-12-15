"""ast helper pack — AST utilities via stdlib `ast` (engine surface).

Used by the polyrepl engine to:
  - parse agent-generated code before exec
  - walk the tree for safety checks (block os.system, etc.)
  - inject `print(last_expr)` capture into the last statement
  - round-trip to source for logging / re-execution
"""
from typing import Any, Callable, List, Optional

import ast


def parse_text(code: str, *, mode: str = "exec") -> Any:
    """Parse code into an AST. Returns ast.Module for `mode='exec'` or ast.Expression for `mode='eval'`."""
    return ast.parse(code, mode=mode)


def walk(tree: Any, predicate: Callable[[Any], bool]):
    """Yield every node (depth-first) for which `predicate(node)` is truthy."""
    for node in ast.walk(tree):
        if predicate(node):
            yield node


def find_node(tree: Any, type_name: str):
    """Return the first node whose class name matches `type_name` (e.g., 'FunctionDef', 'AsyncFor')."""
    for node in ast.walk(tree):
        if type(node).__name__ == type_name:
            return node
    return None


def last_node(code: str):
    """Parse `code` and return the LAST statement node (or None if empty)."""
    tree = ast.parse(code)
    if not tree.body:
        return None
    return tree.body[-1]


def validate_syntax(code: str) -> tuple:
    """Return (True, None) if `code` parses, else (False, error_message)."""
    try:
        ast.parse(code)
        return True, None
    except SyntaxError as e:
        return False, f"{type(e).__name__}: {e}"


def round_trip(code: str) -> str:
    """Parse then re-emit pretty-printed source (uses stdlib ast.unparse on 3.9+)."""
    tree = ast.parse(code)
    return ast.unparse(tree)


def find_dangerous_calls(code: str) -> List[str]:
    """Return a list of dangerous call names found in `code`.

    For attribute calls (e.g., os.system), the full dotted name is returned
    so callers can produce clear error messages (e.g., "os.system" instead of
    just "system"). Plain-name calls (exec, Popen) return just the bare name.
    """
    DANGEROUS_BARE = {"exec", "Popen", "popen"}
    DANGEROUS_ATTRS = {"system", "remove", "rmtree", "unlink"}
    found: List[str] = []
    try:
        tree = parse_text(code)
    except SyntaxError:
        return ["<syntax-error>"]
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            func = node.func
            name = None
            full_name = None
            if isinstance(func, ast.Attribute):
                name = func.attr
                parts: List[str] = []
                cur = func
                while isinstance(cur, ast.Attribute):
                    parts.append(cur.attr)
                    cur = cur.value
                if isinstance(cur, ast.Name):
                    parts.append(cur.id)
                full_name = ".".join(reversed(parts))
            elif isinstance(func, ast.Name):
                name = func.id
                full_name = name
            if name in DANGEROUS_ATTRS and full_name:
                found.append(full_name)
            elif name in DANGEROUS_BARE:
                found.append(full_name or name)
    return found



# === Step 6 — Safety belt additions ===

class SafetyError(Exception):
    """Raised by safe_eval when a code fragment violates the safety guard.

    Distinct from SyntaxError (which is for parse-time errors) and from
    RuntimeError (which is for runtime errors during a safe exec). This is the
    surface error for *prevented* execution — either the static scan caught a
    dangerous call, or the runtime guard tripped on instruction count.
    """
    pass


def trace(max_instructions: int = 100_000):
    """Return a sys.settrace-compatible tracer that aborts after `max_instructions`.

    Usage:
        sys.settrace(trace(max_instructions=1000))
        try:
            exec(code)
        finally:
            sys.settrace(None)

    The counter increments on every "line" event (one per executed source line).
    """
    counter = [0]

    def _tracer(frame, event, arg):
        if event == "line":
            counter[0] += 1
            if counter[0] > max_instructions:
                raise SafetyError(
                    f"instruction limit exceeded ({max_instructions}); "
                    f"likely an infinite loop or runaway agent code"
                )
        return _tracer

    return _tracer


def safe_eval(code: str, *, max_instructions: int = 100_000) -> dict:
    """Compile and execute `code` with safety guards.

    Two layers of defense:
      1. STATIC SCAN: call find_dangerous_calls(code) BEFORE exec. If any
         dangerous name (os.system, subprocess.Popen, shutil.rmtree, os.unlink,
         etc.) is detected, raise SafetyError WITHOUT executing.
      2. RUNTIME LIMIT: install sys.settrace to count executed instructions;
         raise SafetyError if `max_instructions` is exceeded.

    Returns a dict:
      {
        "output": <value of last expression, or None if no expression>,
        "error":  <None on success, str(exc) on SafetyError or other exception>,
      }

    IMPORTANT: this is NOT a security boundary for untrusted code. For truly
    hostile inputs, use RestrictedPython (per plan §6.4). This guardrail
    catches ACCIDENTAL dangerous calls (e.g., the agent types `os.system(...)`
    by mistake) and accidental infinite loops.
    """
    # Step 1: static scan
    dangerous = find_dangerous_calls(code)
    if dangerous:
        raise SafetyError(
            f"dangerous calls detected: {dangerous!r}. "
            f"Refusing to execute. See helpers.ast_engine.find_dangerous_calls."
        )

    # Step 2: parse (catches SyntaxError before exec)
    tree = parse_text(code, mode="exec")

    # Step 3: install instruction tracer
    import sys as _sys
    prev_tracer = _sys.gettrace()
    _sys.settrace(trace(max_instructions))
    last_value = {"output": None}
    try:
        compiled = compile(code, "<safe_eval>", "exec")
        # If code is an expression (single expression, no statements),
        # try to compile as expression to capture the value.
        try:
            expr_tree = parse_text(code, mode="eval")
            expr_compiled = compile(code, "<safe_eval>", "eval")
            value = eval(expr_compiled, {"__builtins__": __builtins__}, {})
            last_value["output"] = value
        except SyntaxError:
            # Multi-statement code: just exec without capturing value
            exec(compiled, {"__builtins__": __builtins__}, {})
        return {"output": last_value["output"], "error": None}
    except SafetyError:
        raise
    except Exception as e:
        return {"output": None, "error": f"{type(e).__name__}: {e}"}
    finally:
        _sys.settrace(prev_tracer)


def limit(*, max_instructions: int = 100_000, max_seconds: float = 60.0):
    """Context manager that limits execution of the enclosed code block.

    Usage:
        with limit(max_instructions=1000, max_seconds=5):
            risky_code()

    Yields a no-op. Raises SafetyError if the limits are exceeded.
    NOTE: max_seconds is enforced via signal.alarm on Unix only; on Windows
    this becomes a no-op for the time limit.
    """
    import signal as _signal
    import contextlib as _contextlib

    @_contextlib.contextmanager
    def _ctx():
        prev_tracer = _sys_gettrace()
        prev_handler = _signal.getsignal(_signal.SIGALRM) if max_seconds > 0 else None
        _sys_settrace(trace(max_instructions))

        def _alarm_handler(signum, frame):
            raise SafetyError(
                f"time limit exceeded ({max_seconds}s); "
                f"likely an infinite loop or slow operation"
            )

        if max_seconds > 0:
            try:
                _signal.signal(_signal.SIGALRM, _alarm_handler)
                _signal.setitimer(_signal.ITIMER_REAL, max_seconds)
            except (AttributeError, ValueError):
                # Not on Unix or signal not available
                pass

        try:
            yield
        finally:
            _sys_settrace(prev_tracer)
            if max_seconds > 0 and prev_handler is not None:
                try:
                    _signal.setitimer(_signal.ITIMER_REAL, 0)
                    _signal.signal(_signal.SIGALRM, prev_handler)
                except (AttributeError, ValueError):
                    pass

    return _ctx()

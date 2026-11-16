"""src/python/advisor.py -- Pre-execution advisor (RF-301 + RNF-32 + RNF-33)."""
import ast
from dataclasses import dataclass, field
from typing import List


@dataclass
class Advice:
    """Per Section 11.2 of the plan: 3-field advice dict."""
    missing_imports: List[str] = field(default_factory=list)
    risk_flags: List[str] = field(default_factory=list)
    suggested_helpers: List[str] = field(default_factory=list)
    # Retired JEV planner slot (RF-3107): kept empty for Advice shape compatibility.
    prompt_aware_helpers: List[str] = field(default_factory=list)


# Known heavy stdlib/third-party calls
_KNOWN_HEAVY_ATTRS = frozenset({
    "read_csv", "load", "read_parquet", "fit", "train",
    "compile", "exec", "read_json", "to_csv",
})
_KNOWN_HEAVY_NAMES = frozenset({
    "compile", "exec", "eval",
})


def _collect_imports(tree: ast.AST) -> set:
    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            for alias in node.names:
                imported.add(alias.asname or alias.name)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                imported.add((alias.asname or alias.name).split(".")[0])
    return imported


def _collect_referenced_names(tree: ast.AST) -> set:
    referenced = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load):
            referenced.add(node.id)
        elif isinstance(node, ast.Attribute):
            # Walk to the root name (e.g., np.array -> np)
            root = node
            while isinstance(root, ast.Attribute):
                root = root.value
            if isinstance(root, ast.Name):
                referenced.add(root.id)
    return referenced


def _detect_missing_imports(tree: ast.AST) -> list:
    imported = _collect_imports(tree)
    referenced = _collect_referenced_names(tree)
    import builtins
    builtin_names = set(dir(builtins))
    missing = []
    for name in referenced:
        if name in imported or name in builtin_names or name.startswith("_"):
            continue
        missing.append(name)
    return sorted(set(missing))


def _detect_infinite_loop_risk(tree: ast.AST) -> bool:
    for node in ast.walk(tree):
        if isinstance(node, ast.While):
            # while True: ... (no break) is always infinite
            if isinstance(node.test, ast.Constant) and node.test.value is True:
                if not any(isinstance(n, ast.Break) for n in ast.walk(node)):
                    return True
            # while <name>: ... may be infinite; flag if no break
            elif not any(isinstance(n, ast.Break) for n in ast.walk(node)):
                return True
        elif isinstance(node, (ast.For, ast.AsyncFor)):
            # for <name> in <expr>: ... is potentially infinite if expr is infinite
            # Conservative: only flag if the iter is a call to a known infinite generator
            # For V1, we don't flag for-loops (range() and finite iters are safe)
            pass
    return False


def _detect_heavy_calls(tree: ast.AST) -> bool:
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Name) and func.id in _KNOWN_HEAVY_NAMES:
                return True
            if isinstance(func, ast.Attribute) and func.attr in _KNOWN_HEAVY_ATTRS:
                return True
    return False


def advise(code: str, intent, agent_state_keys=None) -> Advice:
    """Pre-execution advisor (RF-301).

    RNF-32: never raises. On any internal error, returns Advice with
    risk_flags=['ADVISOR_UNAVAILABLE'].
    RNF-33: output contains only key names and enum strings; no secrets.
    RNF-31: deterministic for same input bytes.
    """
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError):
        return Advice(risk_flags=["ADVISOR_UNAVAILABLE"])

    try:
        missing = _detect_missing_imports(tree)
        risks = []
        if _detect_infinite_loop_risk(tree):
            risks.append("RUNTIME_INFINITE_LOOP_RISK")
        if _detect_heavy_calls(tree):
            risks.append("KNOWN_HEAVY_CALL")
        return Advice(missing_imports=missing, risk_flags=risks, suggested_helpers=[])
    except Exception:
        return Advice(risk_flags=["ADVISOR_UNAVAILABLE"])


# RF-302 + audit patch P-06 sub-step 13.1: optional sub-LLM hook.
def advise_with_subllm(code, intent, *, backend=None, subllm_enabled=False, agent_state_keys=None):
    base = advise(code, intent, agent_state_keys=agent_state_keys)
    if not subllm_enabled or backend is None:
        return base
    try:
        prompt = "Analyze the following Python code for risks:\n" + code + "\nIntent: " + intent.name
        response = backend.query(prompt)
        extra = []
        if isinstance(response, str):
            # Parse "EXTRA_RISK: NAME" patterns anywhere in the response.
            # Supports "EXTRA_RISK: A; EXTRA_RISK: B" or "EXTRA_RISK: A EXTRA_RISK: B".
            import re as _re
            for m in _re.finditer(r"EXTRA_RISK:\s*([A-Z_][A-Z0-9_]*)", response):
                flag = m.group(1).strip()
                if flag and flag not in base.risk_flags and flag not in extra:
                    extra.append(flag)
        if extra:
            return Advice(
                missing_imports=base.missing_imports,
                risk_flags=base.risk_flags + extra,
                suggested_helpers=base.suggested_helpers,
                prompt_aware_helpers=base.prompt_aware_helpers,
            )
        return base
    except Exception:
        return base

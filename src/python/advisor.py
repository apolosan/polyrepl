"""src/python/advisor.py -- Pre-execution advisor (RF-301 + RNF-32 + RNF-33)."""
import ast
import os
from dataclasses import dataclass, field
from typing import List


@dataclass
class Advice:
    """Per Section 11.2 of the plan: 3-field advice dict."""
    missing_imports: List[str] = field(default_factory=list)
    risk_flags: List[str] = field(default_factory=list)
    suggested_helpers: List[str] = field(default_factory=list)
    # I.1 (Plan §6 Passo 3.3): planner-sourced suggestions, kept separate from the
    # rule-based ones so a caller can tell what came from Jev. Empty unless the
    # planner is enabled AND a prompt was supplied.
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


# I.1 (Plan §6 Passo 3.3): prompt -> helper suggestions from the Jev planner.
# Opt-in via POLYREPL_JEV_PLANNER=1 so the default path stays offline and
# deterministic (RNF-31: same input bytes => same Advice).
def prompt_recommendations(prompt, catalog=None, context=None) -> List[str]:
    """Ordered `pack.function` names the planner suggests for `prompt`.

    Degraded by design (RNF-32): the flag being off, an empty prompt, an
    unavailable helper catalog or an unreachable Jev all yield [] rather than an
    exception — the advisor must never break the turn it advises.
    """
    if os.environ.get("POLYREPL_JEV_PLANNER") != "1":
        return []
    if not isinstance(prompt, str) or not prompt.strip():
        return []
    try:
        from helpers import jev_planner  # local import: keep advisor import cost flat
    except Exception:
        return []
    entries = catalog
    if entries is None:
        try:  # the live catalog is the only source of valid helper names
            from helpers import framework as _framework
            entries = [
                {"name": f"{pack}.{name}", "doc": (getattr(module, "__doc__", "") or "")}
                for pack, module in _framework._PACKS.items()
                for name in _framework.list_helpers(pack)
                if "." in f"{pack}.{name}"
            ]
        except Exception:
            return []
    try:
        plan = jev_planner.plan(prompt, entries, context=context)
    except Exception:  # includes helpers.jev.JevUnavailable
        return []
    return [step["name"] for step in plan.get("steps", []) if step.get("name")]


def advise(code: str, intent, agent_state_keys=None, prompt=None, planner_context=None,
           planner_catalog=None) -> Advice:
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
        planned = prompt_recommendations(prompt, catalog=planner_catalog,
                                        context=planner_context) if prompt else []
        return Advice(missing_imports=missing, risk_flags=risks, suggested_helpers=[],
                      prompt_aware_helpers=planned)
    except Exception:
        return Advice(risk_flags=["ADVISOR_UNAVAILABLE"])


# RF-302 + audit patch P-06 sub-step 13.1: optional sub-LLM hook.
def advise_with_subllm(code, intent, *, backend=None, subllm_enabled=False, agent_state_keys=None,
                       prompt=None, planner_context=None, planner_catalog=None):
    base = advise(code, intent, agent_state_keys=agent_state_keys, prompt=prompt,
                  planner_context=planner_context, planner_catalog=planner_catalog)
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

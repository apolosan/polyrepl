"""RF-571: `helpers.skills` facade over src/python/learning/skills (R5).

Bundle subsystem (export/import_/sync, RF-640..RF-648) removed 2026-10-17:
the visible, shippable polyrepl-skills/ directory is no longer part of the
product. The remaining surface covers synthesize/list/describe/run/promote/demote,
which read directly from the private runtime store (.agent/learning/skills/).
"""
import os as _os
import sys as _sys

_SRC = _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))
if _SRC not in _sys.path:
    _sys.path.insert(0, _SRC)

from learning import skills as _sk


def synthesize(cluster: dict) -> dict:
    """helpers.skills.synthesize(cluster) -> dict

    Deterministic, gates-checked skill artifact for one observed pattern cluster."""
    return _sk.synthesize(cluster)


def list(project_root: str = None) -> list:
    """helpers.skills.list() -> list[dict]

    Metadata of every generated skill (reads the sidecar; never executes generated code)."""
    return _sk.list_skills(_root(project_root))


def describe(project_root: str, slug: str) -> dict:
    """helpers.skills.describe(slug) -> dict

    Docstring/params/kind of one generated skill."""
    return _sk.describe(_root(project_root), slug)


def run(project_root: str, slug: str, params: dict) -> dict:
    """helpers.skills.run(slug, params) -> dict

    Explicit execution; failures are recorded (two consecutive failures demote the skill)."""
    return _sk.run(_root(project_root), slug, params or {})


def promote(project_root: str, slug: str) -> bool:
    """helpers.skills.promote(slug) -> bool

    Explicit, reversible promotion of a generated skill."""
    return _sk.promote(_root(project_root), slug)


def demote(project_root: str, slug: str) -> bool:
    """helpers.skills.demote(slug) -> bool

    Reverts a promotion (or reacts to the two-consecutive-failure rule)."""
    return _sk.demote(_root(project_root), slug)


def _root(project_root: str = None) -> str:
    import os

    return os.path.abspath(project_root or os.environ.get("PYREPL_PROJECT_ROOT") or os.getcwd())

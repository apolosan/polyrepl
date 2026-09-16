"""RF-571: `helpers.skills` facade over src/python/learning/skills (R5)."""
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


def export(project_root: str = None) -> dict:
    """RF-641: refresh the visible, shippable bundle (`polyrepl-skills/`) from the store."""
    from learning import bundle as _bundle

    return _bundle.export_bundle(_root(project_root))


def import_(project_root: str = None) -> dict:
    """RF-644: register every behavior shipped into `polyrepl-skills/` (no clustering)."""
    from learning import bundle as _bundle

    return _bundle.import_bundle(_root(project_root))


def sync(project_root: str = None) -> dict:
    """RF-644/RF-641: import what was shipped in, then export what is known locally."""
    from learning import bundle as _bundle

    return _bundle.sync(_root(project_root))

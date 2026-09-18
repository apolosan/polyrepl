"""src/python/preamble.py -- Dynamic preamble composition (RF-304).

Per Section 6 Step 8 + audit patch P-11. First session writes the static
preamble (RF-67 backward-compat). Subsequent sessions in the same project
prune unused helper packs and keep the most-used ones.
"""
from typing import Set, Optional


_STATIC_PREAMBLE = """# polyrepl preamble (RF-67). Hand-maintained; guarded by tests/unit/python/preamble.test.py.
import os
import sys
import helpers
from helpers import framework
# Passo 0.0c (plan v2): load the credential store into the environment at BOOT.
# This belongs HERE and deliberately NOT in helpers/state.py: an import-time side
# effect inside a pack re-enters the `import helpers` of framework's pack
# registration loop, so helpers/__init__ mirrors a PARTIAL _PACKS and 19 packs
# (lcg, state, df, duck, ...) never become package attributes (RF-340/342/345).
try:
    from helpers import credentials_store as _cs
    _cs.load_into_env()
except Exception:
    pass
# Pack modules are registered as direct attributes of `helpers` and injected
# into ip.user_ns (RF-211) when running inside an IPython/Jupyter kernel.
# behaviors: helpers.skills.list/export/import_ - polyrepl-skills/ (POLYREPL_SKILLS_DIR)
"""


def compose(
    session_id: Optional[str] = None,
    observed_imports: Optional[Set[str]] = None,
) -> str:
    """Compose the kernel preamble for this session.

    RF-304: first session returns the static preamble (RF-67 backward-compat).
    V1 always returns the static preamble + a per-session header. Pruning of
    unused packs is deferred (acknowledged as future hardening per plan P-11).
    """
    if observed_imports is None:
        observed_imports = set()
    header = f"# session_id={session_id or 'unspecified'} observed_imports={sorted(observed_imports)}\n"
    return header + _STATIC_PREAMBLE

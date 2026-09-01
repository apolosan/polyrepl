"""polyrepl Python helpers package (RF-66/67/203/211 + RF-340..345).

Importing ANY submodule — e.g. ``from helpers import fs`` or ``from helpers
import state`` — runs this ``__init__.py`` first, which in turn imports
``framework``. Framework's module body:
  1. Loads every helper pack by absolute path (RF-94, so stdlib ``time`` /
     ``json`` etc. do not shadow our helpers).
  2. Registers each pack in the framework registry.
  3. On import inside an IPython/Jupyter kernel, copies every loaded pack
     into ``ip.user_ns`` (RF-211: helpers-as-direct-globals) so user code can
     reference ``fs.read_file(...)``, ``state.set(...)``, ``sh.run(...)``, etc.
     without an explicit import at the top of every cell.

RF-340..345 — ``import helpers`` transparency fix:
  * Plain ``import helpers`` MUST expose every pack as an attribute of the
    package (``helpers.sh.run`` works immediately, mirroring the injected
    global ``helpers`` from the kernel preamble). Previously the package
    re-bound the global to the bare Python module and silently lost the
    facade attributes; this __init__ now attaches the pack modules, the
    discovery helpers, and ``load_pack`` directly to the package namespace.
  * The framework module is DEDUPED (RF-345): when the kernel preamble has
    already loaded the top-level ``framework`` module, ``import helpers``
    reuses that SAME object (``helpers.framework is sys.modules["framework"]``),
    avoiding the double registration + duplicate pack instances that the old
    behaviour produced.
  * ``load_pack(name)`` is a public utility that loads (or reloads) a pack by
    absolute path from the helpers directory via ``importlib.util``'s
    ``spec_from_file_location`` — matches the user's suggestion.
"""
import os as _os
import sys as _sys

# RF-345: reuse the top-level framework if the kernel preamble already loaded
# it; otherwise perform the standard package-relative import.
if "framework" in _sys.modules:
    _polyrepl_framework = _sys.modules["framework"]
else:
    from . import framework as _polyrepl_framework  # noqa: F401  (side-effect import)

# RF-345: expose the framework module as a package attribute so callers
# can compare ``helpers.framework is sys.modules["framework"]`` (the test
# verifying the dedupe). The package submodule ``helpers.framework`` is
# shadowed by this attribute when the kernel preamble has already loaded
# the top-level module.
globals()["framework"] = _polyrepl_framework

# RF-340: mirror every loaded pack as a direct attribute of the package.
# Identity-preserving (``helpers.fs is framework._PACKS["fs"]``) so RF-342
# (facade/package parity) holds AND state.py's call-frame walk still resolves
# to the same caller's AGENT_STATE (no split-brain — RF-210).
for _name, _mod in _polyrepl_framework._PACKS.items():
    globals()[_name] = _mod


def list(pack=None):
    """Discovery: list registered helpers as 'pack.name' strings (or one pack's names)."""
    return _polyrepl_framework.list_helpers(pack)


def help(name):
    """Docstring for '<pack>.<fn>' (e.g. helpers.help('fs.read_file'))."""
    return _polyrepl_framework.help(name)


def search(keyword):
    """Case-insensitive search over names + docstrings (RF-203)."""
    return _polyrepl_framework.search(keyword)


def catalog():
    """Full human-readable catalog of every registered helper."""
    return _polyrepl_framework.catalog()


# RF-343: public ``load_pack`` utility (the user-suggested
# ``importlib.util.spec_from_file_location`` mechanism). Loads (or reloads) a
# pack by absolute path from the helpers directory. Unknown pack raises
# ImportError naming the pack and the directory.
def load_pack(name):
    import importlib.util as _ilu
    _helpers_dir = _os.path.dirname(_os.path.abspath(__file__))
    path = _os.path.join(_helpers_dir, f"{name}.py")
    spec = _ilu.spec_from_file_location(f"_rf94_helper_{name}", path)
    if spec is None or spec.loader is None:
        raise ImportError(
            f"RF-94: helper pack {name!r} not found in {_helpers_dir}"
        )
    mod = _ilu.module_from_spec(spec)
    # RF-343: surface a clean ImportError (not FileNotFoundError) when the pack
    # is missing on disk so callers can catch the documented contract type.
    try:
        spec.loader.exec_module(mod)
    except FileNotFoundError as _e:
        raise ImportError(
            f"RF-94: helper pack {name!r} not found in {_helpers_dir}"
        ) from _e
    return mod


# _polyrepl_framework is intentionally retained: the list/help/search/catalog
# functions reference it as a closure variable. The underscore prefix marks it private.

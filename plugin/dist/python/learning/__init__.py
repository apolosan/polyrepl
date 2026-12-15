"""Unsupervised learning subsystem (plan docs/IMPROVEMENTS_PLAN_UNSUPERVISED_LEARNING_02.md).

Privacy posture (P-02/P-12): only fingerprints, hashes and metrics are persisted — never raw
script text or raw prompts. Everything lives under `<project>/.agent/learning/`.

RF-LEARN-LAZY-01 (2026-10-21): this module used to import ELEVEN submodules eagerly. Every
`python -m learning.recommend` invocation (twice per polyrepl turn, in its own cold process)
therefore paid `consolidate` -> `train` -> `reduce` -> `autoencoder` (and numpy, on a host that has
it) before touching sqlite. The package surface is now lazy (PEP 562 `__getattr__`):
`import learning` loads nothing, and `learning.recommend` / `from learning import store` resolve on
first use. `__all__` and `__dir__` keep the public surface discoverable.
"""
from importlib import import_module

#: Submodules reachable as attributes (`learning.store`, `from learning import pairs`, ...).
_SUBMODULES = frozenset({
    "ae_train",
    "artifacts",
    "autoencoder",
    "clusters",
    "config",
    "consolidate",
    "embed",
    "envcapture",
    "generalize",
    "intent",
    "invoke",
    "journal",
    "keras_ae",
    "keras_xmeans",
    "kkeras",
    "libs",
    "pairs",
    "recommend",
    "reduce",
    "runtime_counter",
    "skills",
    "status",
    "store",
    "telemetry",
    "textvec",
    "train",
    "universes",
    "worker",
    "xmeans",
})

#: Names re-exported from a submodule without importing that submodule eagerly.
_REEXPORTS = {
    "MIN_PATTERN_SAMPLES": ("config", "MIN_PATTERN_SAMPLES"),
    "run_consolidation": ("consolidate", "consolidate"),
}

__all__ = [
    "MIN_PATTERN_SAMPLES",
    "run_consolidation",
    *sorted(_SUBMODULES),
]


def __getattr__(name: str):
    """PEP 562 laziness: import the submodule (or re-export) only when it is asked for."""
    if name in _SUBMODULES:
        return import_module("." + name, __name__)
    if name in _REEXPORTS:
        module_name, attribute = _REEXPORTS[name]
        return getattr(import_module("." + module_name, __name__), attribute)
    raise AttributeError("module %r has no attribute %r" % (__name__, name))


def __dir__():
    return sorted(__all__)

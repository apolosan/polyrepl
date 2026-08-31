"""polyrepl Python helpers package (RF-66/67/203/211).

Importing ANY submodule — e.g. `from helpers import fs` or `from helpers import
state` — runs this `__init__.py` first, which in turn imports `framework`.
Framework's module body:
  1. Loads every helper pack by absolute path (RF-94, so stdlib `time` /
     `json` etc. do not shadow our helpers).
  2. Registers each pack in the framework registry.
  3. On import inside an IPython/Jupyter kernel, copies every loaded pack
     into `ip.user_ns` (RF-211: helpers-as-direct-globals) so user code can
     reference `fs.read_file(...)`, `state.set(...)`, `sh.run(...)`, etc.
     without an explicit import at the top of every cell.

In `python3 -c '...'` unit-test processes (no IPython), the auto-inject step
is a no-op via its try/except guard; the registered packs remain accessible
via `from helpers import fs, state, ...` as before.
"""
from . import framework as _polyrepl_framework  # noqa: F401  (side-effect import)
del _polyrepl_framework

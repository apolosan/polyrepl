"""RF-507: `helpers.libhub` facade (R2 of the v2 plan).

The library layer was reachable only via an explicit `import libhub`, which made it invisible
to exploration (H11: 2.2 % of turns). This module is loaded under the PUBLIC pack name
`libhub` (whitelist override in framework.py, same mechanism as json_pack -> json); the file
itself is named `libhub_pack.py` so it cannot shadow the real `libhub` package on sys.path.
"""
import os as _os
import sys as _sys

_SRC = _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))
if _SRC not in _sys.path:
    _sys.path.insert(0, _SRC)

from libhub import (  # noqa: F401
    catalog,
    describe,
    ensure,
    get,
    list_tier,
    policy,
    status,
)

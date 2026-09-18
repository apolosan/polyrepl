"""libhub/targets.py -- RF-801/RF-812: the provisioning target set.

The user contract (2026-09-16): every polyrepl use must leave the PYREPL interpreter able to import
the ELEVEN named scientific libraries PLUS every package declared in `helpers.libhub.catalog()`.
This module owns that union as data: one row per pip distribution, with the import name needed to
probe it and the provenance of the requirement.
"""

import sys
from typing import Any, Dict, Iterable, List, Optional, Tuple

#: The eleven libraries the user named explicitly. `pip` is what gets installed, `import` is what
#: gets probed -- they differ for `scikit-learn` -> `sklearn`.
CORE_LIBS: Tuple[Tuple[str, str], ...] = (
    ("keras", "keras"),
    ("langgraph", "langgraph"),
    ("matplotlib", "matplotlib"),
    ("numba", "numba"),
    ("numpy", "numpy"),
    ("pandas", "pandas"),
    ("scikit-learn", "sklearn"),
    ("scipy", "scipy"),
    ("sympy", "sympy"),
    ("tensorflow", "tensorflow"),
    ("torch", "torch"),
)

#: Distributions whose import name is not the pip name (probe correctness).
IMPORT_ALIASES: Dict[str, str] = {
    "scikit-learn": "sklearn",
    "python-dateutil": "dateutil",
    "pypdf2": "PyPDF2",
    "restrictedpython": "RestrictedPython",
    "pillow": "PIL",
    "beautifulsoup4": "bs4",
    "pyyaml": "yaml",
}

#: Distributions whose upstream wheels do NOT cover a given CPython minor. This is EXPLICIT DATA, not
#: inference: `tensorflow` 2.21.0 publishes cp310/cp311/cp312/cp313 only, so on cp314 it can never be
#: imported. Under RF-806 the persistence overlay is armed only when EVERY target verifies, so an
#: ABI-unsatisfiable target silently made the overlay permanently inert and hid every provisioned
#: library from the kernel (RF-1014). Keeping the data declarative and network-free makes the
#: exemption auditable instead of guessed (RNF-1004).
ABI_UNSUPPORTED: Dict[str, Tuple[str, ...]] = {
    "tensorflow": ("3.14",),
}

SOURCE_CORE = "core"
SOURCE_CATALOG = "catalog"


def import_name_for(pip_name: str, declared: Optional[str] = None) -> str:
    """Import name for a distribution: the declared one wins, then the alias table, then identity."""
    if declared:
        return declared
    return IMPORT_ALIASES.get(pip_name.lower(), pip_name)


def target_set(catalog_entries: Optional[Iterable[Dict[str, Any]]] = None) -> List[Dict[str, str]]:
    """The union of the eleven named libraries and the libhub catalog, deduplicated by pip name.

    Deterministic (sorted by pip name) so a plan is reproducible across boots and test runs.
    """
    if catalog_entries is None:
        from .catalog import catalog as _catalog

        catalog_entries = _catalog()
    rows: Dict[str, Dict[str, str]] = {}
    for pip_name, import_name in CORE_LIBS:
        rows[pip_name] = {"pip": pip_name, "import": import_name, "source": SOURCE_CORE}
    for entry in catalog_entries:
        pip_name = str(entry.get("pip_name") or entry.get("name") or "").strip()
        if not pip_name:
            continue
        rows.setdefault(
            pip_name,
            {
                "pip": pip_name,
                "import": import_name_for(pip_name, entry.get("import_name")),
                "source": SOURCE_CATALOG,
            },
        )
    return [rows[key] for key in sorted(rows)]


def pip_names(rows: Iterable[Dict[str, Any]]) -> List[str]:
    return [str(row["pip"]) for row in rows]


def running_minor(version_info: Optional[Iterable[int]] = None) -> str:
    """The MAJOR.MINOR of the running interpreter (or of an injected version_info)."""
    info = tuple(version_info) if version_info is not None else tuple(sys.version_info)
    return "%d.%d" % (info[0], info[1])


def abi_supported(pip_name: str, minor: Optional[str] = None) -> bool:
    """True when the distribution can be installed for `minor` (default: the running interpreter)."""
    declared = ABI_UNSUPPORTED.get(str(pip_name).lower(), ())
    return (minor or running_minor()) not in declared


def eligible(rows: Iterable[Dict[str, Any]], minor: Optional[str] = None) -> List[Dict[str, Any]]:
    """The ABI-eligible subset of `rows` -- the only rows RF-806's arming gate may count."""
    return [row for row in rows if abi_supported(str(row.get("pip") or ""), minor)]

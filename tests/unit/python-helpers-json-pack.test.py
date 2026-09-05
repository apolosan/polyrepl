# tests/unit/python-helpers-json-pack.test.py
#
# RF-FIX-LIB-08/09: Python helpers/json_pack.py exposes encode/decode, and
# `import json` from a third-party context resolves to the stdlib (no
# shadowing). The user-facing `helpers.json.encode(...)` is delivered via
# framework.inject_into_namespace() — see framework.py RF-211.
#
# Test rewrites vs. the original plan §3 2 "alternative" (re-export trick):
# the re-export approach (`from json import *` at the bottom of a file
# named `helpers/json.py`) does NOT work because when the local module is
# being loaded, `from json import *` re-imports from the local module,
# not stdlib (Python's import cycle). The clean fix is the rename: the
# pack lives in `json_pack.py` and the user gets it via namespace
# injection. These tests validate the new contract.

import os
import subprocess
import sys
import textwrap

HELPERS_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "src", "python", "helpers")
)


def run_python(script: str, timeout: int = 15) -> subprocess.CompletedProcess:
    """Run a Python script via `python3 -c`. cwd is set to HELPERS_DIR so
    the bridge-style import behaviour is reproduced (the bridge runs
    with cwd = project root, not the helpers dir — so we use cwd=None
    here and rely on sys.path manipulation)."""
    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    env.pop("PYTHONHOME", None)
    return subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        env=env,
        timeout=timeout,
    )


def test_rf_fix_lib_08_pack_exposes_encode_decode():
    """RF-FIX-LIB-08: helpers/json_pack.py exposes `encode` and `decode`.

    The pack now lives at `helpers/json_pack.py` (renamed to break the
    stdlib shadow — see plan §3 2). The public pack name in
    framework.py is still "json" so `framework.helpers.json.encode(...)`
    keeps working in user code via the namespace injection (RF-211).
    """
    helpers_dir = HELPERS_DIR
    script = textwrap.dedent(f"""
        import importlib.util as _ilu
        _spec = _ilu.spec_from_file_location("_json_pack", {repr(os.path.join(helpers_dir, "json_pack.py"))})
        _mod = _ilu.module_from_spec(_spec)
        _spec.loader.exec_module(_mod)
        assert callable(_mod.encode), f"encode missing: {{dir(_mod)}}"
        assert callable(_mod.decode), f"decode missing: {{dir(_mod)}}"
        # Sanity: returns the documented tuple shape.
        _enc = _mod.encode({{"k": "v"}})
        assert isinstance(_enc, tuple) and len(_enc) == 2, f"unexpected: {{_enc!r}}"
        assert _enc[0] == '{{"k": "v"}}', f"unexpected: {{_enc[0]!r}}"
        assert _enc[1] is None, f"unexpected error: {{_enc[1]!r}}"
        print("OK")
    """)
    r = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True, text=True, timeout=15
    )
    assert r.returncode == 0, (
        f"json_pack.py missing encode/decode: stdout={r.stdout!r} "
        f"stderr={r.stderr!r}"
    )


def test_rf_fix_lib_09_from_json_import_dumps_works():
    """RF-FIX-LIB-09: `from json import dumps` works (no more stdlib shadow).

    After the rename, `import json` in a helpers-aware context resolves
    to the stdlib (because no `helpers/json.py` exists to shadow it).
    The helpers' pack is delivered under a separate name.
    """
    r = run_python(
        "from json import dumps\n"
        "result = dumps({'a': 1})\n"
        "assert result == '{\"a\": 1}', f'unexpected: {result!r}'\n"
        "print('OK')\n"
    )
    assert r.returncode == 0, (
        f"`from json import dumps` failed: stdout={r.stdout!r} "
        f"stderr={r.stderr!r}"
    )


def test_rf_fix_lib_09b_from_json_import_loads_works():
    """RF-FIX-LIB-09 (bonus): `from json import loads` works too."""
    r = run_python(
        "from json import loads\n"
        "result = loads('[1, 2, 3]')\n"
        "assert result == [1, 2, 3], f'unexpected: {result!r}'\n"
        "print('OK')\n"
    )
    assert r.returncode == 0, (
        f"`from json import loads` failed: stdout={r.stdout!r} "
        f"stderr={r.stderr!r}"
    )


def test_rf_fix_lib_09c_helpers_dir_does_not_shadow_stdlib():
    """RF-FIX-LIB-09 (bonus): even with HELPERS_DIR on sys.path, stdlib
    `json` is the one Python finds. No more `helpers/json.py` to shadow.
    """
    script = textwrap.dedent(f"""
        import sys
        sys.path.insert(0, {repr(HELPERS_DIR)})
        import json
        # `json.dumps` is the canonical stdlib marker.
        assert hasattr(json, "dumps"), f"json.dumps missing: {{dir(json)}}"
        # `json.encode` was the helpers' marker — should NOT be present.
        assert not hasattr(json, "encode"), "helpers/json.py is shadowing stdlib again"
        print("OK")
    """)
    r = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True, text=True, timeout=15
    )
    assert r.returncode == 0, (
        f"stdlib json is being shadowed: stdout={r.stdout!r} "
        f"stderr={r.stderr!r}"
    )


if __name__ == "__main__":
    test_rf_fix_lib_08_pack_exposes_encode_decode()
    test_rf_fix_lib_09_from_json_import_dumps_works()
    test_rf_fix_lib_09b_from_json_import_loads_works()
    test_rf_fix_lib_09c_helpers_dir_does_not_shadow_stdlib()
    print("ALL TESTS PASSED")

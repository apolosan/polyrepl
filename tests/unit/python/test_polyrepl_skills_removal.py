"""RF-640..RF-648 removal contract: polyrepl-skills/ bundle subsystem is gone.

Regression net: if bundle.py or polyrepl-skills/ is re-introduced, this test fails
and the operator must consciously decide whether to bring the feature back.
Carve-out: P4 (pi-extension-developer-tdd) — tests for abandoned behavior deleted.
"""
import os

# tests/unit/python/<this>.py  -> dirname x 4 = repo root
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
BUNDLE_PY = os.path.join(ROOT, "src", "python", "learning", "bundle.py")
BUNDLE_DIR = os.path.join(ROOT, "polyrepl-skills")
HELPERS_PY = os.path.join(ROOT, "src", "python", "helpers", "skills.py")
PREAMBLE_PY = os.path.join(ROOT, "src", "python", "preamble.py")
JS_SKILLS = os.path.join(ROOT, "src", "js", "helpers", "skills.js")


def test_bundle_py_does_not_exist():
    assert not os.path.exists(BUNDLE_PY), "bundle.py must be removed: " + BUNDLE_PY


def test_polyrepl_skills_dir_does_not_exist():
    assert not os.path.exists(BUNDLE_DIR), "polyrepl-skills/ must be removed: " + BUNDLE_DIR


def test_helpers_skills_lacks_export_import_sync():
    with open(HELPERS_PY) as f:
        src = f.read()
    for forbidden in ("def export(", "def import_(", "def sync("):
        assert forbidden not in src, forbidden + " must be removed from helpers/skills.py"


def test_preamble_does_not_advertise_bundle():
    with open(PREAMBLE_PY) as f:
        for line in f:
            assert "polyrepl-skills" not in line, "preamble.py still mentions polyrepl-skills: " + repr(line)
            assert "POLYREPL_SKILLS_DIR" not in line, "preamble.py still mentions POLYREPL_SKILLS_DIR: " + repr(line)


def test_js_helpers_skills_lacks_bundle_methods():
    if os.path.exists(JS_SKILLS):
        with open(JS_SKILLS) as f:
            src = f.read()
        for forbidden in ("export", "import_", "sync"):
            assert forbidden not in src, "js/helpers/skills.js still defines " + forbidden


def test_no_polyrepl_skills_dir_anywhere_in_root():
    if os.path.isdir(ROOT):
        for name in os.listdir(ROOT):
            full = os.path.join(ROOT, name)
            if os.path.isdir(full):
                assert name != "polyrepl-skills", "stale polyrepl-skills dir: " + full

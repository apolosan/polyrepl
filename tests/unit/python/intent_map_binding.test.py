"""tests/unit/python/intent_map_binding.test.py -- RF-505 + RF-511 (R2 of the v2 plan).

Cross-language contract: every task->capability target declared in the TS index
(`src/repl/capabilities.ts` TASK_MAP) MUST exist in the live Python registry, and the same
capability MUST be documented in docs/LIBRARIES.md (doc binding, patch P-07/F-09).
"""
import os
import re
import sys
import unittest

_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
_PY = os.path.join(_ROOT, "src", "python")
for _p in (_PY, os.path.join(_PY, "helpers")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import framework  # noqa: E402

_TS = os.path.join(_ROOT, "src", "repl", "capabilities.ts")
_DOC = os.path.join(_ROOT, "docs", "LIBRARIES.md")


def _task_map_targets():
    src = open(_TS, encoding="utf-8").read()
    block = re.search(r"const TASK_MAP[^=]*=\s*\[(.*?)\];", src, re.S)
    assert block, "TASK_MAP not found in capabilities.ts"
    return re.findall(r'\[\s*"[a-z]+"\s*,\s*"([^"]+)"\s*\]', block.group(1))


class TestIntentMap(unittest.TestCase):
    def test_RF_505_every_mapped_target_exists_in_the_registry(self):
        registered = set(framework.list_helpers())
        missing = []
        for target in _task_map_targets():
            for fn in target.replace("helpers.", "").split("/"):
                if not any(name.startswith(f"{fn}.") for name in registered):
                    missing.append(fn)
        self.assertEqual(missing, [], f"intent map points at non-existent helpers: {missing}")

    def test_RF_505_map_is_not_empty_and_covers_the_gap_packs(self):
        targets = _task_map_targets()
        self.assertGreaterEqual(len(targets), 6)
        joined = " ".join(targets)
        self.assertIn("helpers.sh", joined, "the shell gap (15.2% adoption) must be mapped")
        self.assertIn("helpers.df", joined)

    def test_RF_511_docs_mention_every_mapped_capability(self):
        doc = open(_DOC, encoding="utf-8").read()
        missing = [t for t in _task_map_targets() if t.replace("helpers.", "").split("/")[0] not in doc]
        self.assertEqual(missing, [], f"docs/LIBRARIES.md must document: {missing}")


if __name__ == "__main__":
    unittest.main(verbosity=2)

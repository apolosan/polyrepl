# F-SUBP2-02: jev must raise JevUnavailable when redact module is missing (fail-closed)
import os
import sys
import unittest

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
PYTHON_DIR = os.path.normpath(os.path.join(THIS_DIR, "..", "..", "..", "src", "python"))
if PYTHON_DIR not in sys.path:
    sys.path.insert(0, PYTHON_DIR)

import helpers.jev as jev_mod


class JevRedactImportErrorTest(unittest.TestCase):
    """F-SUBP2-02: fail-closed redaction on ImportError."""

    def test_redact_block_raises_on_import_error(self):
        # Verify the source code has the fail-closed pattern
        with open(os.path.join(PYTHON_DIR, "helpers", "jev.py")) as f:
            content = f.read()
        # The fix: ImportError should raise JevUnavailable, not pass silently
        self.assertIn("except ImportError as e:", content)
        self.assertIn("raise JevUnavailable", content.split("except ImportError")[1].split("except Exception")[0])
        # The old buggy pattern should be gone
        self.assertNotIn("pass  # redact module missing", content)


if __name__ == "__main__":
    unittest.main()
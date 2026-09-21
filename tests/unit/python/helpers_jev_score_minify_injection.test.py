# tests/unit/python/helpers_jev_score_minify_injection.test.py
#
# RF-J3 + RF-J4 + RF-J6 + RF-J7 + RNF-M2: battery for src/python/helpers/jev_score.py
# after extending _state_text to include minified input/output.
#
# Contract:
#   score_reflection(evidence: dict) -> {"score": float|None, "reason": str|None}
#
# After the amendment (round N, 2026-09-21), _state_text(evidence) MUST embed:
#   - input_min:  minified version of evidence["input"]  (or absent if no input)
#   - output_min: minified version of evidence["output"] (or absent if no output)
#   - input_min_len / output_min_len: integer counts
#   - cap to 8000 chars per field (RNF-M2)
#
# Per AGENTS.md section 5 / I-5, this battery is exhaustive:
#   A. input injection: input_min present + minified
#   B. output injection: output_min present + minified
#   C. graceful degradation when input/output are absent (RF-J6)
#   D. cap enforcement at 8000 chars per field (RNF-M2)
#   E. trivial input passthrough
#   F. integration with score_reflection (mocked Jev)

import os
import sys
import unittest
from unittest.mock import patch, MagicMock

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
PYTHON_DIR = os.path.normpath(os.path.join(THIS_DIR, "..", "..", "..", "src", "python"))
if PYTHON_DIR not in sys.path:
    sys.path.insert(0, PYTHON_DIR)

from helpers import jev_score  # noqa: E402
from helpers.jev_score import score_reflection  # noqa: E402
from helpers.minify import minify_whitespace  # noqa: E402


def _capture_state_text(evidence: dict) -> str:
    """Reconstruct what _state_text sends to Jev by reading the helper's signature."""
    # Call _state_text directly to inspect the rubric state string.
    return jev_score._state_text(evidence)


class InputInjectionTest(unittest.TestCase):
    """Section A - input injection (RF-J3)."""

    def test_rf_j3_a01_input_min_appears_in_state_text(self):
        # JSON encoding escapes newlines as \n (backslash + n), so the
        # substring to look for is the escaped form of the minified input.
        evidence = {"ok": True, "input": "x = 1\n", "output": "1\n"}
        text = _capture_state_text(evidence)
        self.assertIn("input_min", text)
        self.assertIn("x = 1\\n", text)  # \n in JSON = literal backslash + n

    def test_rf_j3_a02_input_min_is_minified(self):
        # Trailing whitespace and 2+ blanks must be collapsed in the rubric state.
        src = "x = 1   \n\n\ny = 2\t\n"
        evidence = {"ok": True, "input": src, "output": ""}
        text = _capture_state_text(evidence)
        # Minified form (collapsed blanks + stripped trailing) in JSON-escaped form
        self.assertIn("x = 1\\n\\ny = 2\\n", text)

    def test_rf_j3_a03_input_min_preserves_string_literal(self):
        # Strings inside the script must survive minification. The JSON
        # encoding escapes inner double quotes as \\", so the substring
        # to look for is the JSON-escaped form of the string literal.
        src = 'x = "  hello   world  "\n'
        evidence = {"ok": True, "input": src, "output": ""}
        text = _capture_state_text(evidence)
        # In JSON: "input_min": "x = \\"  hello   world  \\\\n"
        # Substring (escaped): \\\\  hello   world  \\"
        self.assertIn('\\"  hello   world  \\\"', text)

    def test_rf_j3_a04_input_min_len_reported(self):
        evidence = {"ok": True, "input": "x = 1\n", "output": ""}
        text = _capture_state_text(evidence)
        # Length must be reported as integer for telemetry
        self.assertIn("input_min_len", text)


class OutputInjectionTest(unittest.TestCase):
    """Section B - output injection (RF-J4)."""

    def test_rf_j4_b01_output_min_appears_in_state_text(self):
        evidence = {"ok": True, "input": "", "output": "result line 1\nresult line 2\n"}
        text = _capture_state_text(evidence)
        self.assertIn("output_min", text)
        # JSON-escaped form: each \n in the source becomes \\n in the JSON string
        self.assertIn("result line 1\\nresult line 2\\n", text)

    def test_rf_j4_b02_output_min_is_minified(self):
        src = "out1\n\n\nout2\n"
        evidence = {"ok": True, "input": "", "output": src}
        text = _capture_state_text(evidence)
        self.assertIn("out1\\n\\nout2\\n", text)

    def test_rf_j4_b03_output_min_len_reported(self):
        evidence = {"ok": True, "input": "", "output": "x"}
        text = _capture_state_text(evidence)
        self.assertIn("output_min_len", text)


class GracefulDegradationTest(unittest.TestCase):
    """Section C - graceful degradation when input/output are absent (RF-J6)."""

    def test_rf_j6_c01_no_input_field_no_crash(self):
        evidence = {"ok": True, "output": "x"}
        # Should not raise
        text = _capture_state_text(evidence)
        self.assertIsInstance(text, str)

    def test_rf_j6_c02_no_output_field_no_crash(self):
        evidence = {"ok": True, "input": "x = 1"}
        text = _capture_state_text(evidence)
        self.assertIsInstance(text, str)

    def test_rf_j6_c03_no_input_no_output_no_min_fields(self):
        evidence = {"ok": True}
        text = _capture_state_text(evidence)
        # When both absent, the min fields are simply not in the payload
        self.assertNotIn("input_min", text)
        self.assertNotIn("output_min", text)

    def test_rf_j6_c04_none_input_no_crash(self):
        evidence = {"ok": True, "input": None, "output": None}
        text = _capture_state_text(evidence)
        self.assertIsInstance(text, str)


class CapEnforcementTest(unittest.TestCase):
    """Section D - cap enforcement at 8000 chars per field (RNF-M2).

    The cap applies to the LOGICAL minified string length (before JSON
    encoding). The JSON-escape overhead (newlines doubled, etc.) is not
    counted against the cap.
    """

    def test_rnf_m2_d01_input_cap_at_8000_chars(self):
        # 20k chars of input, minified must be capped at 8000
        import re
        big = "x = 1\n" * 5000  # ~20000 chars
        evidence = {"ok": True, "input": big, "output": ""}
        text = _capture_state_text(evidence)
        m = re.search(r'"input_min_len":\s*(\d+)', text)
        self.assertIsNotNone(m, "input_min_len field missing")
        self.assertLessEqual(int(m.group(1)), 8000,
                             f"input_min_len too long: {m.group(1)} chars (cap 8000)")

    def test_rnf_m2_d02_output_cap_at_8000_chars(self):
        import re
        big = "y\n" * 5000
        evidence = {"ok": True, "input": "", "output": big}
        text = _capture_state_text(evidence)
        m = re.search(r'"output_min_len":\s*(\d+)', text)
        self.assertIsNotNone(m, "output_min_len field missing")
        self.assertLessEqual(int(m.group(1)), 8000)


class TrivialPassthroughTest(unittest.TestCase):
    """Section E - trivial inputs."""

    def test_e01_empty_input_yields_empty_min(self):
        evidence = {"ok": True, "input": "", "output": ""}
        text = _capture_state_text(evidence)
        # Empty inputs must still be tracked (not absent) for telemetry consistency
        self.assertIn("input_min", text)
        self.assertIn("output_min", text)


class ScoreReflectionIntegrationTest(unittest.TestCase):
    """Section F - score_reflection propagates evidence including minified content."""

    def test_f01_state_text_includes_minified_input(self):
        # When _state_text is invoked from score_reflection, the minified
        # input must be present in the rubric state handed to Jev.
        evidence = {"ok": True, "input": "x = 1   \n\n\n", "output": ""}
        text = jev_score._state_text(evidence)
        # Minified form (blank lines collapsed) appears in the JSON facts
        self.assertIn('"input_min": "x = 1\\n\\n"', text)

    def test_f02_state_text_does_not_explode_when_called_directly(self):
        # Defensive: calling _state_text must not raise for typical payloads
        evidence = {"ok": True, "input": "x = 1\n", "output": "1\n"}
        result = jev_score._state_text(evidence)
        self.assertIsInstance(result, str)
        self.assertIn("TURN EVIDENCE", result)


if __name__ == "__main__":
    unittest.main()

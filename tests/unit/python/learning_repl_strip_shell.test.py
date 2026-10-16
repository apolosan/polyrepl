"""
RF-SH-026 / RF-2012 (shell surface parity): the Python mirror of the situation
sanitiser must strip the shell runtime spans too, so ENVIRONMENT_UNIVERSE /
ACTION_UNIVERSE narratives stay operational on every surface.

Before this fix the mirror removed python/lua/julia/lisp/sbcl/js but kept
"REPL shell" / "Bash REPL" / "SHREPL" in the learner narratives.
"""
import os
import sys
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning.envcapture import sanitize_for_domains  # noqa: E402

SHELL_SPANS = [
    "REPL shell",
    "REPL bash",
    "REPL sh",
    "Bash REPL",
    "POSIX shell REPL",
    "Shell REPL",
    "SHREPL",
]


class ReplStripShellParity(unittest.TestCase):
    def test_RF_SH_026_S1_removes_each_shell_runtime_span(self):
        for span in SHELL_SPANS:
            out = sanitize_for_domains("O usuario quer rodar a suite; " + span + " esta ativo agora")
            low = out.lower()
            self.assertNotIn("repl shell", low, span)
            self.assertNotIn("repl bash", low, span)
            self.assertNotIn("repl sh", low, span)
            self.assertNotIn("bash repl", low, span)
            self.assertNotIn("posix shell repl", low, span)
            self.assertNotIn("shell repl", low, span)
            self.assertNotIn("shrepl", low, span)
            self.assertIn("rodar a suite", out, span)

    def test_RF_SH_026_S2_only_runtime_collapses_to_empty(self):
        self.assertEqual(sanitize_for_domains("SHREPL Bash REPL POSIX shell REPL REPL shell"), "")

    def test_RF_SH_026_S3_preserves_operational_content(self):
        narrative = (
            "A copia de trabalho tem dois arquivos modificados; o build falha por dependencia "
            "ausente; a proxima acao e corrigir o parser antes de rodar a suite."
        )
        self.assertEqual(sanitize_for_domains(narrative), narrative)


if __name__ == "__main__":
    unittest.main()

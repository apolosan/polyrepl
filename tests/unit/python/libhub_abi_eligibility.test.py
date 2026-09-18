"""tests/unit/python/libhub_abi_eligibility.test.py -- RF-1014 / RF-806 / RF-801.

An interpreter fixes the ABI available to provisioning. `tensorflow` publishes wheels for cp310..cp313
only, so on CPython 3.14 it can NEVER verify. RF-806 arms the persistence overlay only when EVERY
target verifies, so an ABI-unsatisfiable target silently made the overlay permanently inert and hid all
32 provisioned libraries from the kernel.

User decision (this turn): keep CPython 3.14 as the head of the candidate set and stop treating
`tensorflow` as a REQUIRED target there. The amended contract is:

  * RF-801 stands -- `target_set()` still contains all eleven named libraries on every interpreter.
  * RF-806 stands for every ABI-ELIGIBLE target -- an eligible target that fails still blocks arming.
  * RF-1014 scopes the arming gate: a target that upstream cannot ship for the running minor is
    ineligible and MUST NOT block the overlay.
  * RNF-1004 requires the ABI data to be explicit, declarative and network-free (auditable).

Every side effect is injected, so the battery is hermetic."""

import os
import shutil
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from libhub import autoinstall as A  # noqa: E402
from libhub import targets as T  # noqa: E402


def _env(**over):
    base = {
        "PYREPL_LIBHUB_ENABLED": "1",
        "PYREPL_LIBHUB_POLICY": "auto",
        "PYREPL_LIBHUB_AUTOINSTALL": "1",
        "PYREPL_LIBHUB_HERMETIC": "0",
        "PYREPL_LIBHUB_TIMEOUT": "120",
    }
    base.update(over)
    return base


class _Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


class _Runner:
    """Records install commands; fails when the requirements CONTENT names a blocked package."""

    def __init__(self, fail_on=(), rc=1, stderr="boom"):
        self.calls = []
        self.fail_on = set(fail_on)
        self.rc = rc
        self.stderr = stderr

    def __call__(self, argv, timeout_s):
        self.calls.append((list(argv), timeout_s))
        body = ""
        try:
            with open(argv[-1], encoding="utf-8") as fh:
                body = fh.read()
        except OSError:
            body = " ".join(argv)
        if any(name in body for name in self.fail_on):
            return {"rc": self.rc, "stdout": "", "stderr": self.stderr}
        return {"rc": 0, "stdout": "", "stderr": ""}


class _Probe:
    def __init__(self, present=()):
        self.present = set(present)

    def __call__(self, import_name):
        return import_name in self.present


def _rows(pips):
    return [{"pip": p, "import": p, "source": "core"} for p in pips]


class AbiEligibilityTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="libhub-abi-")
        self._saved = {k: os.environ.get(k) for k in _env()}
        for k, v in _env().items():
            os.environ[k] = v

    def tearDown(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(self.root, ignore_errors=True)

    # ------------------------------------------- RF-801 stands: the eleven are still members
    def test_RF_1014_target_set_still_contains_tensorflow_on_every_interpreter(self):
        pips = {row["pip"] for row in T.target_set()}
        for name in ("numpy", "scipy", "pandas", "scikit-learn", "torch", "sympy", "numba",
                     "langgraph", "keras", "tensorflow", "matplotlib"):
            self.assertIn(name, pips, f"{name} must stay a member of target_set() (RF-801)")

    # ------------------------------------------- RF-1014 / RNF-1004: declarative ABI data
    def test_RF_1014_abi_support_is_a_pure_function_of_pip_and_minor(self):
        self.assertFalse(T.abi_supported("tensorflow", "3.14"),
                         "tensorflow publishes no cp314 wheel, so it is ineligible on 3.14")
        self.assertTrue(T.abi_supported("tensorflow", "3.13"),
                        "tensorflow ships cp313 wheels, so it stays eligible there")
        self.assertTrue(T.abi_supported("tensorflow", "3.12"))
        self.assertTrue(T.abi_supported("numpy", "3.14"),
                        "numpy is ABI-independent here and must never be exempted")
        self.assertTrue(T.abi_supported("torch", "3.14"))
        # determinism: the answer may not drift between two identical calls
        self.assertEqual(T.abi_supported("tensorflow", "3.14"), T.abi_supported("tensorflow", "3.14"))

    def test_RNF_1004_the_abi_table_is_explicit_data_not_inference(self):
        self.assertIsInstance(T.ABI_UNSUPPORTED, dict)
        for name, minors in T.ABI_UNSUPPORTED.items():
            self.assertIsInstance(name, str)
            self.assertIsInstance(minors, (tuple, list))
            for minor in minors:
                self.assertRegex(str(minor), r"^\d+\.\d+$",
                                 "minors must be declared as MAJOR.MINOR, never as a range or a guess")

    # ------------------------------------------- RF-1014 + RF-806: arming ignores ineligible
    def test_RF_1014_an_abi_ineligible_target_does_not_block_arming(self):
        rows = _rows(("torch", "numba", "tensorflow"))
        got = A.install_now(self.root, runner=_Runner(), probe=_Probe(present=("torch", "numba")),
                            now=_Clock(), targets=rows, minor="3.14")
        self.assertTrue(got["overlay_ready"],
                        "the eligible subset fully verified, so the overlay must arm on cp314")
        with open(A.paths(self.root)["overlay"], encoding="ascii") as fh:
            self.assertEqual(fh.read().splitlines(), ["numba", "torch"])

    # ------------------------------------------- RF-806 survives for ABI-ELIGIBLE targets
    def test_RF_1014_an_eligible_target_that_fails_still_blocks_arming(self):
        rows = _rows(("torch", "tensorflow"))
        got = A.install_now(self.root, runner=_Runner(fail_on=("torch",)),
                            probe=_Probe(present=()), now=_Clock(), targets=rows, minor="3.14")
        self.assertFalse(got["overlay_ready"],
                         "tensorflow is ineligible but torch is not -- a failing eligible target must "
                         "still leave the overlay inert (RF-806)")

    def test_RF_1014_ineligibility_is_scoped_to_the_declared_minor(self):
        rows = _rows(("torch", "tensorflow"))
        # On 3.13 tensorflow IS eligible, so an unverified tensorflow must block arming again.
        got = A.install_now(self.root, runner=_Runner(), probe=_Probe(present=("torch",)),
                            now=_Clock(), targets=rows, minor="3.13")
        self.assertFalse(got["overlay_ready"],
                         "on an ABI that CAN host tensorflow, RF-806 applies unchanged")


if __name__ == "__main__":
    unittest.main(verbosity=2)

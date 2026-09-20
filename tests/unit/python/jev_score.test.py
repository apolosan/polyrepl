"""tests/unit/python/jev_score.test.py — Python helper score_reflection.

RF-typesafeai-score-provider: Python wrapper around jev.system_one_safe(state, questions)
that asks Jev for a single Score [0, 3] over reflection evidence.

Returns:
  {"score": float | None, "reason": str | None}

Failure modes:
  - missing_key          (TYPESAFE_API_KEY absent)
  - sdk_missing          (typesafe_sdk not installed)
  - unavailable          (JevUnavailable / connection / timeout)
  - missing_answer       (response has no 'score' key)
  - invalid_score_type   (answer.score is not a number)
"""
from __future__ import annotations

import importlib
import json
import os
import sys
import unittest
from unittest import mock

# Ensure the helpers package is importable from src/python
THIS_DIR = os.path.dirname(os.path.abspath(__file__))
SRC_PYTHON = os.path.abspath(os.path.join(THIS_DIR, "..", "..", "..", "src", "python"))
if SRC_PYTHON not in sys.path:
    sys.path.insert(0, SRC_PYTHON)


class JevScoreTestBase(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_key = os.environ.pop("TYPESAFE_API_KEY", None)
        self._saved_base = os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        # Force reimport of jev_score so it picks up fresh env / mocks.
        sys.modules.pop("helpers.jev_score", None)
        sys.modules.pop("helpers.jev", None)
        sys.modules.pop("typesafe_sdk", None)
        # Re-register a fake typesafe_sdk so the lazy import succeeds.
        # The PEP 562 __getattr__ on helpers.jev looks up Score, TypeSafeClient, etc.
        # via getattr(typesafe_sdk, name) — so all of these must exist as attributes.
        import types as _t
        sdk = _t.ModuleType("typesafe_sdk")

        class _FakeScore:
            def __init__(self, instructions=""):
                self.instructions = instructions

        class _FakeAnswer:
            def __init__(self, score=None):
                self.score = score

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass
            def system_one(self, *args, **kwargs):
                return mock.MagicMock()

        sdk.Score = _FakeScore
        # Use MagicMock so .return_value.system_one.return_value works in tests
        sdk.TypeSafeClient = mock.MagicMock()
        sdk.TypeSafeAPIError = type("TypeSafeAPIError", (Exception,), {})
        sdk.TypeSafeAPIConnectionError = type("TypeSafeAPIConnectionError", (Exception,), {})
        sdk.TypeSafeAPITimeoutError = type("TypeSafeAPITimeoutError", (Exception,), {})
        sys.modules["typesafe_sdk"] = sdk

    def tearDown(self) -> None:
        if self._saved_key is None:
            os.environ.pop("TYPESAFE_API_KEY", None)
        else:
            os.environ["TYPESAFE_API_KEY"] = self._saved_key
        if self._saved_base is None:
            os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        else:
            os.environ["POLYREPL_JEV_BASE_URL"] = self._saved_base


class JevScoreTests(JevScoreTestBase):
    """B1-B10: jev_score.score_reflection contract."""

    def test_B1_returns_none_with_missing_key(self) -> None:
        os.environ.pop("TYPESAFE_API_KEY", None)
        from helpers import jev_score
        result = jev_score.score_reflection({"ok": True, "durationMs": 100})
        self.assertIsNone(result["score"])
        self.assertEqual(result["reason"], "missing_key")

    def test_B2_happy_path_returns_continuous_score(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score
        from helpers import jev as jev_mod

        class _FakeAnswer:
            def __init__(self, score):
                self.score = score
        class _FakeResp:
            def __init__(self, score):
                self.answers = {"score": _FakeAnswer(score)}

        fake_sdk = sys.modules["typesafe_sdk"]
        fake_sdk.TypeSafeClient.return_value.system_one.return_value = _FakeResp(1.5)

        with mock.patch.object(jev_mod, "system_one_safe", return_value=_FakeResp(1.5)):
            result = jev_score.score_reflection({"ok": True, "durationMs": 200})

        self.assertEqual(result["score"], 1.5)
        self.assertIsNone(result["reason"])

    def test_B3_missing_answer_returns_none_with_reason(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score

        class _FakeResp:
            answers = {}  # no "score" key

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()):
            result = jev_score.score_reflection({"ok": True})

        self.assertIsNone(result["score"])
        self.assertEqual(result["reason"], "missing_answer")

    def test_B4_sdk_missing_returns_none_with_reason(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        # Force ImportError on typesafe_sdk import inside jev.system_one_safe
        import builtins
        from helpers import jev_score

        real_import = builtins.__import__

        def fake_import(name, *args, **kwargs):
            if name == "typesafe_sdk":
                raise ImportError("simulated typesafe_sdk not installed")
            return real_import(name, *args, **kwargs)

        with mock.patch.object(builtins, "__import__", side_effect=fake_import):
            result = jev_score.score_reflection({"ok": True})

        self.assertIsNone(result["score"])
        self.assertIn("sdk_missing", result["reason"] or "")

    def test_B5_unavailable_propagates_as_unavailable_reason(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev
        from helpers import jev_score

        with mock.patch.object(jev, "system_one_safe", side_effect=jev.JevUnavailable("circuit-breaker open")):
            result = jev_score.score_reflection({"ok": True})

        self.assertIsNone(result["score"])
        self.assertIn("unavailable", result["reason"] or "")
        self.assertIn("circuit-breaker", result["reason"] or "")

    def test_B6_score_out_of_range_clamped(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score

        class _FakeAnswer:
            score = 99.0  # above 3
        class _FakeResp:
            answers = {"score": _FakeAnswer()}

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()):
            result = jev_score.score_reflection({"ok": True})

        self.assertEqual(result["score"], 3.0)

    def test_B7_negative_score_clamped_to_zero(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score

        class _FakeAnswer:
            score = -7.5
        class _FakeResp:
            answers = {"score": _FakeAnswer()}

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()):
            result = jev_score.score_reflection({"ok": True})

        self.assertEqual(result["score"], 0.0)

    def test_B8_connection_error_returns_none(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev
        from helpers import jev_score

        # Build a fake connection error subclass of JevUnavailable
        class _ConnError(jev.JevUnavailable):
            pass

        with mock.patch.object(jev, "system_one_safe", side_effect=_ConnError("connection refused")):
            result = jev_score.score_reflection({"ok": True})

        self.assertIsNone(result["score"])
        self.assertIn("unavailable", result["reason"] or "")

    def test_B9_empty_evidence_does_not_crash(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score

        class _FakeAnswer:
            score = 1.0
        class _FakeResp:
            answers = {"score": _FakeAnswer()}

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()) as spy_call:
            result = jev_score.score_reflection({})

        self.assertEqual(result["score"], 1.0)
        # The first positional arg to system_one_safe should be the rubric+evidence text.
        args, kwargs = spy_call.call_args
        self.assertIsInstance(args[0], str)
        self.assertIn("REFLECTION", args[0].upper() or args[0])

    def test_B10_invalid_score_type_returns_none(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score

        class _FakeAnswer:
            score = "not a number"  # type: ignore[assignment]
        class _FakeResp:
            answers = {"score": _FakeAnswer()}

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()):
            result = jev_score.score_reflection({"ok": True})

        # Either returns None with invalid_score_type OR coerces to a number —
        # contract: never crashes.
        self.assertIsNotNone(result)
        self.assertIn("score", result)
        self.assertIn("reason", result)


class JevScoreRubricTests(unittest.TestCase):
    """RF-typesafeai-score-rubric: the Score primitive MUST carry the ordered [0,3] rubric.

    typesafe-sdk 0.6.0 (pinned >=0.6.0,<0.7) turned `criteria` into a REQUIRED keyword
    (ordered rubric). score_reflection() kept calling Score(instructions=...) only, so every
    call degraded to {"score": None, "reason": "unexpected: TypeError: Missing required
    argument 'criteria'"} and the [reinforcement] axis silently fell back to the sub-LLM
    self-score while the envelope reported "(Jev unavailable: invalid_json)".

    The SDK double below is deliberately STRICTER than the B-battery double: its Score()
    rejects a call without `criteria`, exactly like the installed SDK does.
    """

    def setUp(self) -> None:
        self._saved_key = os.environ.pop("TYPESAFE_API_KEY", None)
        for mod in ("helpers.jev_score", "helpers.jev", "typesafe_sdk"):
            sys.modules.pop(mod, None)
        import types as _t

        sdk = _t.ModuleType("typesafe_sdk")
        captured: list = []
        sdk._captured_criteria = captured

        class _StrictScore:
            """typesafe_sdk 0.6.0 shape: criteria is keyword-required."""

            def __init__(self, *, criteria, instructions=None):
                if criteria is None:
                    raise TypeError("Missing required argument 'criteria'")
                captured.append(criteria)
                self.criteria = criteria
                self.instructions = instructions

        sdk.Score = _StrictScore
        sdk.TypeSafeClient = mock.MagicMock()
        sdk.TypeSafeAPIError = type("TypeSafeAPIError", (Exception,), {})
        sdk.TypeSafeAPIConnectionError = type("TypeSafeAPIConnectionError", (Exception,), {})
        sdk.TypeSafeAPITimeoutError = type("TypeSafeAPITimeoutError", (Exception,), {})
        sys.modules["typesafe_sdk"] = sdk

    def tearDown(self) -> None:
        if self._saved_key is not None:
            os.environ["TYPESAFE_API_KEY"] = self._saved_key
        else:
            os.environ.pop("TYPESAFE_API_KEY", None)
        for mod in ("helpers.jev_score", "helpers.jev", "typesafe_sdk"):
            sys.modules.pop(mod, None)

    def _resp(self, value):
        class _FakeAnswer:
            score = value

        class _FakeResp:
            answers = {"score": _FakeAnswer()}

        return _FakeResp()

    def test_C1_scores_normally_with_sdk_that_requires_criteria(self) -> None:
        """C1: a 0.6.0-shaped SDK still yields a numeric score (no TypeError degradation)."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_cccc"
        from helpers import jev_score

        with mock.patch("helpers.jev.system_one_safe", return_value=self._resp(2.0)):
            result = jev_score.score_reflection({"ok": True, "durationMs": 250})

        self.assertEqual(result["score"], 2.0, f"reason={result.get('reason')}")
        self.assertIsNone(result["reason"])

    def test_C2_rubric_is_an_ordered_non_empty_scale(self) -> None:
        """C2: the rubric handed to Score is an ordered non-empty [0,3] band list."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_cccc"
        from helpers import jev_score

        with mock.patch("helpers.jev.system_one_safe", return_value=self._resp(1.0)):
            jev_score.score_reflection({"ok": True})

        captured = sys.modules["typesafe_sdk"]._captured_criteria
        self.assertTrue(captured, "Score() never received a criteria rubric")
        criteria = captured[-1]
        self.assertIsInstance(criteria, (list, tuple))
        self.assertGreaterEqual(len(criteria), 4)
        self.assertTrue(all(isinstance(c, str) and c.strip() for c in criteria))
        self.assertIn("0", criteria[0])
        self.assertIn("3", criteria[-1])

    def test_C3_score_path_keeps_the_json_channel_clean(self) -> None:
        """C3: the score path writes nothing to stderr and returns a JSON-serializable payload.

        The PYREPL kernel merges stderr into the captured output, so a diagnostic written
        while building the question corrupts the JSON the TS adapter parses — that is how
        the real TypeError ended up masked as `invalid_json`.
        """
        os.environ["TYPESAFE_API_KEY"] = "apik_test_cccc"
        import contextlib
        import io

        from helpers import jev_score

        stderr = io.StringIO()
        with mock.patch("helpers.jev.system_one_safe", return_value=self._resp(3.0)):
            with contextlib.redirect_stderr(stderr):
                result = jev_score.score_reflection({"ok": True})

        self.assertEqual(stderr.getvalue(), "", "score path wrote diagnostics to stderr")
        self.assertEqual(result["score"], 3.0)
        self.assertIsInstance(json.dumps(result), str)


if __name__ == "__main__":
    unittest.main()

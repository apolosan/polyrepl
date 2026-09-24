"""tests/unit/python/jev_score.test.py — Python helper score_reflection.

RF-typesafeai-score-provider: Python wrapper around jev.system_one_safe(state, questions)
that asks Jev for a single Choice on the integer [-10, +10] reinforcement scale
(21 named options "-10".."+10"; "+10" is the target). RF-typesafeai-score-rubric
amendment (round 6) + RF-typesafeai-score-direct-scale: the score is requested
DIRECTLY on the final scale (no [0, 3] remap, no [0, 3] clamp).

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
        captured_choice: list = []
        sdk._captured_choice = captured_choice

        class _FakeChoice:
            def __init__(self, criteria=None, instructions=None):
                captured_choice.append({"criteria": criteria, "instructions": instructions})
                self.criteria = criteria
                self.instructions = instructions

        class _FakeScore:
            def __init__(self, instructions=""):
                self.instructions = instructions

        class _FakeAnswer:
            def __init__(self, choice=None, probabilities=None, score=None):
                self.choice = choice
                self.probabilities = probabilities if probabilities is not None else {}
                self.score = score

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass
            def system_one(self, *args, **kwargs):
                return mock.MagicMock()

        sdk.Score = _FakeScore
        sdk.Choice = _FakeChoice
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

    def test_B2_happy_path_returns_expected_value_on_direct_scale(self) -> None:
        """B2: RF-typesafeai-score-direct-scale — the score is the expected value over
        the [-10, +10] option probabilities (no [0,3] remap)."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score
        from helpers import jev as jev_mod

        class _FakeAnswer:
            def __init__(self, choice, probabilities):
                self.choice = choice
                self.probabilities = probabilities
        class _FakeResp:
            def __init__(self, choice, probabilities):
                self.answers = {"score": _FakeAnswer(choice, probabilities)}

        fake_sdk = sys.modules["typesafe_sdk"]
        fake_sdk.TypeSafeClient.return_value.system_one.return_value = _FakeResp("+7", {"+3": 0.5, "+7": 0.5})

        with mock.patch.object(jev_mod, "system_one_safe", return_value=_FakeResp("+7", {"+3": 0.5, "+7": 0.5})):
            result = jev_score.score_reflection({"ok": True, "durationMs": 200})

        self.assertEqual(result["score"], 5.0)   # 0.5*3 + 0.5*7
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

    def test_B6_expected_value_above_ceiling_clamped_to_plus_ten(self) -> None:
        """B6: RF-typesafeai-score-direct-scale — malformed probabilities cannot push
        the score past the +10 ceiling (defensive clamp)."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score

        class _FakeAnswer:
            choice = "+10"
            probabilities = {"+10": 2.0}  # weights sum to 2 -> raw expected +20
        class _FakeResp:
            answers = {"score": _FakeAnswer()}

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()):
            result = jev_score.score_reflection({"ok": True})

        self.assertEqual(result["score"], 10.0)

    def test_B7_negative_score_preserved(self) -> None:
        """B7: RF-typesafeai-score-direct-scale — negative reinforcement values are
        legitimate on the [-10, +10] scale and MUST NOT be clamped to zero."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_bbbb"
        from helpers import jev_score

        class _FakeAnswer:
            choice = "-7"
            probabilities = {"-7": 1.0}
        class _FakeResp:
            answers = {"score": _FakeAnswer()}

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()):
            result = jev_score.score_reflection({"ok": True})

        self.assertEqual(result["score"], -7.0)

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
            choice = "+1"
            probabilities = {"+1": 1.0}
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
            choice = "not a number"
            probabilities = {}
        class _FakeResp:
            answers = {"score": _FakeAnswer()}

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()):
            result = jev_score.score_reflection({"ok": True})

        self.assertIsNone(result["score"])
        self.assertEqual(result["reason"], "invalid_score_type")


class JevScoreRubricTests(unittest.TestCase):
    """RF-typesafeai-score-rubric (amended, round 6): the Choice primitive MUST carry the
    ordered 21-option [-10, +10] rubric; "+10" is the target.

    typesafe-sdk 0.6.0 (pinned >=0.6.0,<0.7) requires `criteria` on Choice as well.
    The SDK double below is deliberately STRICTER than the B-battery double: its
    Choice() rejects a call without `criteria`, exactly like the installed SDK does.
    """

    def setUp(self) -> None:
        self._saved_key = os.environ.pop("TYPESAFE_API_KEY", None)
        for mod in ("helpers.jev_score", "helpers.jev", "typesafe_sdk"):
            sys.modules.pop(mod, None)
        import types as _t

        sdk = _t.ModuleType("typesafe_sdk")
        captured: list = []
        sdk._captured_choice = captured

        class _StrictChoice:
            """typesafe_sdk 0.6.0 shape: criteria is keyword-required."""

            def __init__(self, *, criteria, instructions=None):
                if criteria is None:
                    raise TypeError("Missing required argument 'criteria'")
                captured.append({"criteria": criteria, "instructions": instructions})
                self.criteria = criteria
                self.instructions = instructions

        sdk.Choice = _StrictChoice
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

    def _resp(self, choice, probabilities):
        class _FakeAnswer:
            pass

        answer = _FakeAnswer()
        answer.choice = choice
        answer.probabilities = probabilities

        class _FakeResp:
            answers = {"score": answer}

        return _FakeResp()

    def test_C1_scores_normally_with_sdk_that_requires_criteria(self) -> None:
        """C1: a 0.6.0-shaped SDK still yields a numeric score (no TypeError degradation)."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_cccc"
        from helpers import jev_score

        with mock.patch("helpers.jev.system_one_safe", return_value=self._resp("+2", {"+2": 1.0})):
            result = jev_score.score_reflection({"ok": True, "durationMs": 250})

        self.assertEqual(result["score"], 2.0, f"reason={result.get('reason')}")
        self.assertIsNone(result["reason"])

    def test_C2_rubric_is_the_ordered_direct_scale(self) -> None:
        """C2: the rubric handed to Choice is the ordered 21-option [-10, +10] scale."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_cccc"
        from helpers import jev_score

        with mock.patch("helpers.jev.system_one_safe", return_value=self._resp("+1", {"+1": 1.0})):
            jev_score.score_reflection({"ok": True})

        captured = sys.modules["typesafe_sdk"]._captured_choice
        self.assertTrue(captured, "Choice() never received a criteria rubric")
        criteria = captured[-1]["criteria"]
        self.assertIsInstance(criteria, dict)
        expected_labels = ["-10", "-9", "-8", "-7", "-6", "-5", "-4", "-3", "-2", "-1",
                           "0", "+1", "+2", "+3", "+4", "+5", "+6", "+7", "+8", "+9", "+10"]
        self.assertEqual(list(criteria.keys()), expected_labels)
        self.assertTrue(all(isinstance(v, str) and v.strip() for v in criteria.values()))
        instructions = captured[-1]["instructions"] or ""
        self.assertIn("+10", instructions)
        self.assertIn("target", instructions.lower())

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
        with mock.patch("helpers.jev.system_one_safe", return_value=self._resp("+3", {"+3": 1.0})):
            with contextlib.redirect_stderr(stderr):
                result = jev_score.score_reflection({"ok": True})

        self.assertEqual(stderr.getvalue(), "", "score path wrote diagnostics to stderr")
        self.assertEqual(result["score"], 3.0)
        self.assertIsInstance(json.dumps(result), str)


class JevScoreDirectScaleTests(JevScoreTestBase):
    """D1-D11: RF-typesafeai-score-direct-scale — the score is requested DIRECTLY on the
    final integer [-10, +10] scale; the value is the expected value over the option
    probabilities (fallback: the `choice` label), clamped only defensively.
    """

    def _run(self, choice, probabilities, has_probs=True):
        from helpers import jev_score

        class _FakeAnswer:
            pass

        answer = _FakeAnswer()
        answer.choice = choice
        if has_probs:
            answer.probabilities = probabilities

        class _FakeResp:
            answers = {"score": answer}

        with mock.patch("helpers.jev.system_one_safe", return_value=_FakeResp()):
            return jev_score.score_reflection({"ok": True})

    def test_D1_question_primitive_is_choice(self) -> None:
        """D1: the question built for Jev is a Choice (not a zero-based Score)."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        captured = sys.modules["typesafe_sdk"]._captured_choice
        self._run("+1", {"+1": 1.0})
        self.assertTrue(captured, "Choice() was never called")
        self.assertIsInstance(captured[-1]["criteria"], dict)

    def test_D2_choice_has_the_21_signed_labels(self) -> None:
        """D2: the Choice carries exactly the 21 signed option labels, in order."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        self._run("+1", {"+1": 1.0})
        criteria = sys.modules["typesafe_sdk"]._captured_choice[-1]["criteria"]
        labels = list(criteria.keys())
        self.assertEqual(len(labels), 21)
        self.assertEqual(labels[0], "-10")
        self.assertEqual(labels[10], "0")
        self.assertEqual(labels[-1], "+10")

    def test_D3_instructions_name_the_target(self) -> None:
        """D3: the instructions name "+10" as the target of the scale."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        self._run("+1", {"+1": 1.0})
        instructions = sys.modules["typesafe_sdk"]._captured_choice[-1]["instructions"] or ""
        self.assertIn("+10", instructions)
        self.assertIn("target", instructions.lower())

    def test_D4_expected_value_is_the_weighted_mean(self) -> None:
        """D4: the score is Σ label × probability (midpoint case)."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        result = self._run("+10", {"-10": 0.5, "+10": 0.5})
        self.assertEqual(result["score"], 0.0)
        self.assertIsNone(result["reason"])

    def test_D5_falls_back_to_the_choice_label(self) -> None:
        """D5: when probabilities are absent, the `choice` label is the score."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        result = self._run("+7", {}, has_probs=False)
        self.assertEqual(result["score"], 7.0)

    def test_D6_unknown_labels_are_ignored(self) -> None:
        """D6: probability mass on labels outside [-10, +10] is ignored."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        result = self._run("+5", {"+99": 1.0, "+5": 1.0})
        self.assertEqual(result["score"], 5.0)

    def test_D7_unsigned_labels_are_accepted(self) -> None:
        """D7: labels without the explicit "+" sign still parse (defensive)."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        result = self._run("7", {"7": 1.0})
        self.assertEqual(result["score"], 7.0)

    def test_D8_non_numeric_probabilities_are_skipped(self) -> None:
        """D8: non-numeric probability values are skipped, not fatal."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        result = self._run("+4", {"+10": "not-a-number", "+4": 1.0})
        self.assertEqual(result["score"], 4.0)

    def test_D9_nan_probabilities_are_skipped(self) -> None:
        """D9: NaN probability values are skipped, not fatal."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        result = self._run("+6", {"+10": float("nan"), "+6": 1.0})
        self.assertEqual(result["score"], 6.0)

    def test_D10_unusable_answer_is_invalid(self) -> None:
        """D10: an answer with neither a usable label nor probabilities is invalid."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        result = self._run("not a label", {})
        self.assertIsNone(result["score"])
        self.assertEqual(result["reason"], "invalid_score_type")

    def test_D11_expected_value_below_floor_clamped_to_minus_ten(self) -> None:
        """D11: malformed probabilities cannot push the score below the -10 floor."""
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        result = self._run("-10", {"-10": 2.0})
        self.assertEqual(result["score"], -10.0)


if __name__ == "__main__":
    unittest.main()

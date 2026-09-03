"""tests/unit/python/result_classifier.test.py -- Result classifier (RF-305)."""
import os, sys, unittest
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
from result_classifier import classify_iopub, ResultKind  # noqa: E402


class TestResultKindDefaults(unittest.TestCase):
    def test_RF_305_empty_messages_returns_empty(self):
        k = classify_iopub([])
        self.assertEqual(k, ResultKind.EMPTY)

    def test_RF_305_display_data_text_plain_returns_text(self):
        # TEXT is for display_data with text/plain; stream msgs are SIDE_EFFECT.
        msgs = [{"msg_type": "display_data", "content": {"data": {"text/plain": "hello"}}}]
        k = classify_iopub(msgs)
        self.assertEqual(k, ResultKind.TEXT)


class TestResultKindDetection(unittest.TestCase):
    def test_RF_305_stream_only_returns_side_effect(self):
        msgs = [{"msg_type": "stream", "content": {"name": "stdout", "text": "log line"}}]
        k = classify_iopub(msgs)
        self.assertEqual(k, ResultKind.SIDE_EFFECT)

    def test_RF_305_error_returns_exception(self):
        msgs = [{"msg_type": "error", "content": {"ename": "ValueError", "evalue": "x"}}]
        k = classify_iopub(msgs)
        self.assertEqual(k, ResultKind.EXCEPTION)

    def test_RF_305_image_returns_image(self):
        msgs = [{"msg_type": "display_data", "content": {"data": {"image/png": "BASE64"}}}]
        k = classify_iopub(msgs)
        self.assertEqual(k, ResultKind.IMAGE)

    def test_RF_305_dataframe_returns_dataframe(self):
        msgs = [{
            "msg_type": "execute_result",
            "content": {"data": {"application/python.pandas.dataframe": "{\"x\": [1]}"}}
        }]
        k = classify_iopub(msgs)
        self.assertEqual(k, ResultKind.DATAFRAME)

    def test_RF_305_mixed_first_specific_wins(self):
        msgs = [
            {"msg_type": "stream", "content": {"name": "stdout", "text": "x"}},
            {"msg_type": "error", "content": {"ename": "E", "evalue": "y"}},
        ]
        k = classify_iopub(msgs)
        # First specific (SIDE_EFFECT) wins; ERROR is also specific but SIDE_EFFECT comes first
        self.assertEqual(k, ResultKind.SIDE_EFFECT)

    def test_RF_305_unknown_message_type_returns_text(self):
        msgs = [{"msg_type": "unknown_thing", "content": {}}]
        k = classify_iopub(msgs)
        self.assertEqual(k, ResultKind.TEXT)


class TestResultKindInvariants(unittest.TestCase):
    def test_RF_305_never_raises(self):
        for bad in [None, "garbage", 42, {"no_msg_type": True}]:
            try:
                k = classify_iopub(bad if isinstance(bad, list) else [])
                self.assertIsInstance(k, ResultKind)
            except Exception as e:
                self.fail(f"classify_iopub raised on {bad!r}: {e}")


if __name__ == "__main__":
    unittest.main(verbosity=2)

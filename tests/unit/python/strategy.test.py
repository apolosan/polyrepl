"""tests/unit/python/strategy.test.py -- Strategy registry (RF-300, RF-301)."""
import os, sys, unittest
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
from strategy import StrategyRegistry, Strategy, TurnOutcome, get_default  # noqa: E402
from intent import Intent  # noqa: E402


class FakeBridge:
    """Minimal stand-in for the real bridge; records calls."""
    def __init__(self):
        self.calls = []
    def run_turn(self, code, nonce):
        self.calls.append((code, nonce))
        return TurnOutcome(output="ok", error=None)


class TestStrategyRegistry(unittest.TestCase):
    def test_RF_300_default_strategy_runs_synchronously(self):
        reg = StrategyRegistry(bridge=FakeBridge())
        out = reg.execute(Intent.SYNC_COMPUTE, "x = 1", "n1")
        self.assertEqual(out.output, "ok")
        self.assertIsNone(out.error)

    def test_RF_300_unknown_intent_falls_back_to_default(self):
        # Build a fake intent enum value that is not registered
        reg = StrategyRegistry(bridge=FakeBridge())
        # Pass an unknown Intent by using a fresh enum
        from enum import Enum
        class FakeIntent(Enum):
            XYZ = "XYZ"
        out = reg.execute(FakeIntent.XYZ, "y = 1", "n2")
        self.assertEqual(out.output, "ok")

    def test_RF_300_one_strategy_per_intent(self):
        reg = StrategyRegistry(bridge=FakeBridge())
        # Each registered intent must be dispatchable
        for intent in Intent:
            out = reg.execute(intent, "pass", f"n-{intent.name}")
            self.assertIsNotNone(out)

    def test_RF_301_strategy_for_streaming_long_routes_correctly(self):
        bridge = FakeBridge()
        reg = StrategyRegistry(bridge=bridge)
        out = reg.execute(Intent.STREAMING_LONG, "for i in range(10): print(i)", "n-stream")
        # The streaming strategy may add metadata but the bridge still runs
        self.assertEqual(out.output, "ok")
        self.assertEqual(len(bridge.calls), 1)

    def test_RF_300_sync_protocol_execute_sync(self):
        # Per audit patch P-02 sub-step 9.1: strategies are SYNC, not async
        reg = StrategyRegistry(bridge=FakeBridge())
        # execute_sync is the public method; execute is a convenience wrapper
        out = reg.execute_sync(Intent.SYNC_COMPUTE, "x = 1", "n-sync")
        self.assertIsInstance(out, TurnOutcome)


class TestDefaultStrategy(unittest.TestCase):
    def test_RF_300_default_strategy_passes_code_through(self):
        s = get_default()
        self.assertIsInstance(s, Strategy)
        bridge = FakeBridge()
        out = s.execute_sync(bridge, "x = 1", "n1")
        self.assertEqual(bridge.calls[0][0], "x = 1")


class TestTurnOutcome(unittest.TestCase):
    def test_RF_300_turn_outcome_dataclass(self):
        o = TurnOutcome(output="hello", error=None)
        self.assertEqual(o.output, "hello")
        self.assertIsNone(o.error)
        o2 = TurnOutcome(output="", error="boom")
        self.assertEqual(o2.error, "boom")


if __name__ == "__main__":
    unittest.main(verbosity=2)

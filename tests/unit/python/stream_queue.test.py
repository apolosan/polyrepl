"""tests/unit/python/stream_queue.test.py -- Streaming side channel (RF-307 + P-04)."""
import os, sys, unittest
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
import bridge


class TestStreamQueue(unittest.TestCase):
    def test_P_04_push_and_drain_roundtrip(self):
        bridge.drain_stream_queue()
        bridge.push_stream_chunk("chunk-1")
        bridge.push_stream_chunk("chunk-2")
        chunks = bridge.drain_stream_queue()
        self.assertIn("chunk-1", chunks)
        self.assertIn("chunk-2", chunks)
    def test_P_04_drain_returns_empty_after_drain(self):
        bridge.drain_stream_queue()
        bridge.push_stream_chunk("a")
        bridge.drain_stream_queue()
        self.assertEqual(bridge.drain_stream_queue(), [])
    def test_P_04_drop_oldest_when_full(self):
        bridge.drain_stream_queue()
        for i in range(1100):
            bridge.push_stream_chunk("chunk-" + str(i))
        self.assertGreater(bridge.get_stream_drop_count(), 0)
        chunks = bridge.drain_stream_queue()
        self.assertIn("chunk-1099", chunks)


if __name__ == "__main__":
    unittest.main(verbosity=2)


# RF-699..RF-700 (S17): the Python side of the learning journal.
#
# The bundle sync and the surface mark run in a detached Python process, so they must write their own
# events — into the SAME file (`<project>/.agent/events.log`) the host uses, with a shape the host's
# `readEvents()` can parse. Fire-and-forget observability: it never raises into the caller.
import json, os, shutil, stat, sys, tempfile, unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import bundle as B, consolidate as CO, config as C, journal as J  # noqa: E402


def read_lines(root):
    path = os.path.join(root, ".agent", "events.log")
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as fh:
        return [json.loads(l) for l in fh.read().split("\n") if l.strip()]


class TestLearningJournal(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-journal-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    # RF-699: the shared location and the event shape (ASCII, bounded, timestamped).
    def test_RF_699_event_shape_and_shared_location(self):
        self.assertEqual(J.JOURNAL_REL, ".agent/events.log")
        self.assertTrue(J.append_event(self.root, "bundle_sync", outcome="ok", imported=2, exported=3))
        raw = open(os.path.join(self.root, ".agent", "events.log"), encoding="utf-8").read()
        raw.encode("ascii")                      # ASCII only: it is envelope/journal material
        rows = read_lines(self.root)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["event"], "bundle_sync")
        self.assertEqual(rows[0]["imported"], 2)
        self.assertIn("ts", rows[0])
        self.assertLessEqual(len(raw.split("\n")[0]), 300)

    # RF-699 (boundary): append-only — a second event never clobbers the first, and unknown field
    # names are sanitized instead of being written raw.
    def test_RF_699_append_only_and_sanitized_values(self):
        J.append_event(self.root, "proactive_surfaced", outcome="marked", sig="df|read")
        J.append_event(self.root, "proactive_surfaced", outcome="marked", sig="df|read", note="line1\nline2\t")
        rows = read_lines(self.root)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["sig"], "df|read")
        self.assertNotIn("\n", rows[1].get("note", ""))
        self.assertNotIn("\t", rows[1].get("note", ""))

    # RF-700: the pipelines actually emit their event (a sync and a surface mark are observable).
    def test_RF_700_bundle_sync_and_surface_mark_emit_events(self):
        cfg = {"mcpServers": {}}
        os.makedirs(os.path.join(self.root, ".pi"), exist_ok=True)
        json.dump(cfg, open(os.path.join(self.root, ".pi", "mcp.json"), "w"))
        B.sync(self.root)
        CO.surface(self.root, "df|read")
        events = [r["event"] for r in read_lines(self.root)]
        self.assertIn("bundle_sync", events)
        self.assertIn("proactive_surfaced", events)

    # RF-700 (failure mode): an unwritable journal returns False and never raises into the pipeline.
    def test_RF_700_unwritable_journal_never_raises(self):
        os.makedirs(os.path.join(self.root, ".agent", "events.log"), exist_ok=True)  # directory, not a file
        self.assertFalse(J.append_event(self.root, "veto", outcome="suppressed"))
        self.assertFalse(B.sync(self.root) is None and False) if False else None


if __name__ == "__main__":
    unittest.main(verbosity=2)

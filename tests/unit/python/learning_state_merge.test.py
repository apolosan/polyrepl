"""tests/unit/python/learning_state_merge.test.py

RF-3105 (+ RF-634 / RF-2005 / RF-2006 regression net): the Python learner's knob writer
(`helpers.learn.set_top_k` / `set_min_samples` -> `_merge_state`) shares `.agent/polyrepl-state.json`
with the TypeScript host. It must never lose a sibling key, never collide on a temp file with a
concurrent writer, and keep the same owner-only discipline as the host seam (RF-3104).
"""
import json
import multiprocessing as mp
import os
import shutil
import stat
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from helpers import learn  # noqa: E402
from learning import recommend as rc  # noqa: E402

SIBLINGS = {"__polyrepl_ui_locale__": "pt-br", "__polyrepl_last_used_language__": "julia",
            "__polyrepl_tool_active__": False, "nested": {"a": [1, 2, {"b": None}]}, "unicode": "ação 🚀"}


def _state_path(root):
    return os.path.join(root, ".agent", "polyrepl-state.json")


def _seed(root, body):
    os.makedirs(os.path.join(root, ".agent"), exist_ok=True)
    with open(_state_path(root), "w", encoding="utf-8") as fh:
        fh.write(body)


def _read(root):
    with open(_state_path(root), encoding="utf-8") as fh:
        return json.load(fh)


def _hammer(root, worker, rounds, barrier, errors):
    """One concurrent writer: `rounds` distinct keys, all released at the same instant."""
    try:
        barrier.wait(timeout=30)
        for i in range(rounds):
            learn._merge_state(root, f"k_{worker}_{i}", i)
    except Exception as exc:  # reported to the parent; a raise here is the bug under test
        errors.put(f"worker {worker}: {type(exc).__name__}: {exc}")


class TestKnobWritersRegressionNet(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="polyrepl-merge-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_2005_set_top_k_persists_the_clamped_value_and_reads_it_back(self):
        for raw, want in ((4, 4), (99, 7), (0, 1), (-3, 1)):
            self.assertEqual(learn.set_top_k(raw, self.root), want, raw)
            self.assertEqual(_read(self.root)[rc.STATE_TOP_K], want)
            self.assertEqual(learn.top_k(self.root), want)

    def test_RF_2006_set_min_samples_persists_the_clamped_value_and_reads_it_back(self):
        for raw, want in ((50, 50), (10_000, 500), (1, 5)):
            self.assertEqual(learn.set_min_samples(raw, self.root), want, raw)
            self.assertEqual(learn.min_samples(self.root), want)

    def test_RF_634_knob_writes_preserve_every_host_owned_sibling_key(self):
        _seed(self.root, json.dumps(SIBLINGS))
        learn.set_top_k(5, self.root)
        learn.set_min_samples(40, self.root)
        self.assertEqual(_read(self.root), dict(SIBLINGS, **{rc.STATE_TOP_K: 5, rc.STATE_MIN_SAMPLES: 40}))

    def test_RF_634_a_non_object_or_unparsable_body_is_replaced_by_a_state_holding_the_knob(self):
        for body in ("[]", "null", "42", '"s"', "{not json"):
            _seed(self.root, body)
            learn.set_top_k(6, self.root)
            self.assertEqual(_read(self.root), {rc.STATE_TOP_K: 6}, body)

    def test_RF_634_creates_agent_dir_and_leaves_no_temporary_file(self):
        learn.set_top_k(2, self.root)
        learn.set_min_samples(9, self.root)
        self.assertEqual(sorted(os.listdir(os.path.join(self.root, ".agent"))), ["polyrepl-state.json"])


class TestMergeStateConcurrency(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="polyrepl-merge-race-")
        _seed(self.root, json.dumps(SIBLINGS))

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_3105_concurrent_writers_never_lose_a_key_nor_crash_on_a_shared_temp_file(self):
        workers, rounds = 6, 25
        ctx = mp.get_context("fork")
        barrier, errors = ctx.Barrier(workers), ctx.Queue()
        procs = [ctx.Process(target=_hammer, args=(self.root, w, rounds, barrier, errors)) for w in range(workers)]
        for p in procs:
            p.start()
        for p in procs:
            p.join(60)
        failures = []
        while not errors.empty():
            failures.append(errors.get())
        self.assertEqual(failures, [])
        state = _read(self.root)
        missing = [f"k_{w}_{i}" for w in range(workers) for i in range(rounds) if f"k_{w}_{i}" not in state]
        self.assertEqual(missing, [])
        for key, value in SIBLINGS.items():
            self.assertEqual(state[key], value, key)
        self.assertEqual(sorted(os.listdir(os.path.join(self.root, ".agent"))), ["polyrepl-state.json"])

    def test_RF_3105_the_state_file_is_owner_only_like_the_host_seam(self):
        learn.set_top_k(3, self.root)
        self.assertEqual(stat.S_IMODE(os.stat(_state_path(self.root)).st_mode) & 0o077, 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)

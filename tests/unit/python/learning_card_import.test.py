
# RF-716..RF-719 (S4): importing a bundle must REFRESH the card without destroying it.
#
# The naive implementation calls `status.write_card(root, {"status": "ok"})` after an import; `build_card`
# recomputes `candidates`/`proactive` from the report it receives, so a PENDING PROPOSAL would be erased and
# `last` would be fabricated (failsafe finding F-01). The import also must not interleave with a detached
# consolidation (patch P-11), hence the shared lock.
import json, os, shutil, sys, tempfile, unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import bundle as B, config as C, consolidate as CO, status as ST  # noqa: E402

SKILL_SRC = "def run(params=None):\n    return {\"rows\": (params or {}).get(\"rows\", 0)}\n"
META = {"polyrepl_skill": 1, "slug": "csv_write", "kind": "workflow", "label": "csv write",
        "docstring": "write rows to csv", "params": ["rows", "out"], "stages": [{"pack": "df", "verb": "write"}],
        "signature": "df|write", "requires": {"packs": ["df"], "libs": []}, "entrypoint": "skill.py",
        "call": "helpers.skills.run('csv_write', {...})"}


def seed_bundle(root):
    work = os.path.join(B.bundle_dir(root), "csv_write")
    os.makedirs(work, exist_ok=True)
    with open(os.path.join(work, "skill.py"), "w", encoding="utf-8") as fh:
        fh.write(SKILL_SRC)
    with open(os.path.join(work, "skill.json"), "w", encoding="utf-8") as fh:
        json.dump(META, fh)
    return root


def card(root):
    return ST.read_card(root)


class TestCardOnImport(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="card-import-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    # RF-716: a shipped behavior appears in the card on the SAME turn, with no consolidation at all.
    def test_RF_716_import_refreshes_the_card(self):
        seed_bundle(self.root)
        B.import_bundle(self.root)
        c = card(self.root)
        self.assertIsNotNone(c, "the import must leave a readable card")
        self.assertGreaterEqual(c["skills"]["total"], 1)
        self.assertEqual([row["slug"] for row in c["top"]], ["csv_write"])
        self.assertEqual(c["detection"], "waiting")          # no learning turns yet, but the card exists
        self.assertEqual(c["last"]["status"], "bundle_import")

    # RF-717 / F-01: a pending proposal MUST survive the import — the card is merged, not rebuilt.
    def test_RF_717_pending_proposal_survives_the_import(self):
        ST.write_card(self.root, {"status": "ok", "turns": 40, "clusters": 2,
                                  "proactive_candidates": [{"signature": "df|read", "label": "df read->aggregate"}]})
        before = card(self.root)
        self.assertEqual(before["proactive"][0]["label"], "df read->aggregate")
        seed_bundle(self.root)
        B.import_bundle(self.root)
        after = card(self.root)
        self.assertEqual(after["proactive"], before["proactive"], "the pending proposal was erased")
        self.assertEqual(after["candidates"], before["candidates"])
        self.assertEqual(after["last"]["status"], "bundle_import")
        self.assertGreaterEqual(after["skills"]["total"], 1)

    # RF-718: refreshing twice must be idempotent — no timestamp churn in a versioned repository.
    def test_RF_718_second_import_leaves_the_card_stable(self):
        seed_bundle(self.root)
        B.import_bundle(self.root)
        first = json.dumps(card(self.root), sort_keys=True)
        B.import_bundle(self.root)
        second = json.dumps(card(self.root), sort_keys=True)
        self.assertEqual(first, second)

    # RF-719 / P-11: a held consolidation lock makes the sync decline instead of racing it.
    def test_RF_719_sync_respects_the_consolidation_lock(self):
        seed_bundle(self.root)
        self.assertTrue(CO.acquire_lock(self.root))
        try:
            result = B.sync(self.root)
            self.assertTrue(result.get("locked"), result)
            self.assertEqual(result.get("imported", 0), 0)
        finally:
            CO.release_lock(self.root)
        result = B.sync(self.root)
        self.assertFalse(result.get("locked"), result)
        self.assertGreaterEqual(result.get("imported", 0), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)

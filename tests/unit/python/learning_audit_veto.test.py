
# RF-710..RF-714 (S9): the AUDIT VETO — promote nothing that is demonstrably failing.
#
# `clusters.pack_audit` already computed per-pack error evidence (errs, helper_errs, bad, error_rate) and
# `detect_reverts` counted helper->primitive regressions, but `is_candidate` ignored both: a demonstrably
# failing behavior could still be promoted. This battery pins the veto, its noise guard (a 2-turn cluster
# is not evidence), its explainability, the boolean kill switch and the journal event.
import json, os, shutil, sys, tempfile, unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import clusters as CL, config as C, consolidate as CO, journal as J, telemetry as T  # noqa: E402


def rec(session, turn, pack, status="ok", helper_traceback=False, primitives=None):
    row = {"ts": f"2026-09-10T00:{turn:02d}:00Z", "session": session, "turn_index": turn,
           "code_hash": f"{session}-{turn}", "status": status, "duration_ms": 10, "script_bytes": 100,
           "packs": [pack] if pack else [], "libs": [], "verbs": ["run"], "classes": ["shell"]}
    if helper_traceback:
        row["helper_traceback"] = True
    if primitives:
        row["primitives"] = primitives
    return row


def cluster(records, **over):
    # RF-SEPARATION: candidacy now also requires separation evidence (intra_sim - closest sibling);
    # this suite isolates the audit-veto gate, so the cluster is explicitly well separated.
    base = {"id": "c1", "label": "df read", "size": len(records), "sessions": 6,
            "intra_sim": 0.9, "stability": 0.9, "separation": 0.5, "records": records}
    base.update(over)
    return base


def clean_records(n=30):
    return [rec(f"s{i % 6}", i % 12, "df") for i in range(n)]


def dirty_records(n=30, bad_every=2):
    return [rec(f"s{i % 6}", i % 12, "df", status=("error" if i % bad_every == 0 else "ok")) for i in range(n)]


class TestAuditVeto(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(C.derived_config(0) if hasattr(C, "derived_config") else {})
        self.cfg.update({"min_cluster": 20, "min_sessions": 3, "similarity_min": 0.72, "stability_min": 0.6})

    # RF-710: clean evidence never blocks a promotion.
    def test_RF_710_clean_cluster_is_not_vetoed(self):
        c = cluster(clean_records())
        self.assertIsNone(CL.audit_veto(c, self.cfg))
        self.assertTrue(CL.is_candidate(c, self.cfg))

    # RF-711: a high error rate vetoes AND says why (counter, value, threshold) — silences are useless.
    def test_RF_711_error_rate_veto_is_explainable(self):
        c = cluster(dirty_records())
        veto = CL.audit_veto(c, self.cfg)
        self.assertIsNotNone(veto, "a 50% error rate must veto")
        self.assertEqual(veto["stat"], "error_rate")
        self.assertGreater(veto["value"], veto["threshold"])
        self.assertEqual(veto["id"], "c1")
        self.assertFalse(CL.is_candidate(c, self.cfg))

    # RF-712: noise guard — below the minimum evidence the veto must NOT fire.
    def test_RF_712_small_sample_is_not_evidence(self):
        c = cluster(dirty_records(n=4, bad_every=1), size=4, sessions=1)
        self.assertIsNone(CL.audit_veto(c, self.cfg))

    # RF-713: the kill switch is a boolean flag, not a threshold that has to parse `inf`.
    def test_RF_713_kill_switch_disables_the_veto(self):
        os.environ["POLYREPL_AUDIT_VETO"] = "off"
        try:
            self.assertIsNone(CL.audit_veto(cluster(dirty_records()), self.cfg))
        finally:
            os.environ.pop("POLYREPL_AUDIT_VETO", None)
        self.assertIsNotNone(CL.audit_veto(cluster(dirty_records()), self.cfg))

    # RF-714: reverts are a distinct signal — a clean error rate does not excuse regressions.
    def test_RF_714_reverts_veto_independently_of_the_error_rate(self):
        # A revert is a helper -> primitive switch INSIDE one session: build the alternation per
        # session, otherwise (as the first draft did) no session ever sees the transition.
        records = []
        for s in range(6):
            for turn in range(5):
                if turn % 2 == 0:
                    records.append(rec(f"s{s}", turn, "df"))
                else:
                    records.append(rec(f"s{s}", turn, "", primitives=["open"]))
        c = cluster(records)
        veto = CL.audit_veto(c, self.cfg)
        self.assertIsNotNone(veto, "helper->primitive switches are a regression signal")
        self.assertEqual(veto["stat"], "reverts")

    # RF-711 (pipeline): the veto shows up in the report, names the behavior and reaches the journal.
    def test_RF_711_pipeline_reports_and_journals_the_veto(self):
        root = tempfile.mkdtemp(prefix="audit-veto-")
        try:
            C.ensure(root)
            jsonl = C.jsonl_path(root)
            for i in range(72):                       # 2 patterns x 36 turns, 6 sessions each
                session = f"s{i // 12}"
                if i % 2 == 0:
                    T.append(jsonl, rec(session, i % 12, "df"))
                else:
                    # every other shell turn failed with a helper traceback -> error rate ~0.5
                    T.append(jsonl, rec(session, i % 12, "sh",
                                        status=("error" if (i // 2) % 2 == 0 else "ok"),
                                        helper_traceback=True))
            for _ in range(2):
                report = CO.consolidate(root)
            self.assertEqual(report["status"], "ok", report)
            self.assertGreaterEqual(report.get("suppressed_by_audit", 0), 1, report)
            details = report.get("suppressed_audit") or []
            self.assertTrue(details, report)
            self.assertIn("stat", details[0])
            rows = [json.loads(l) for l in open(os.path.join(root, ".agent", "events.log"), encoding="utf-8").read().split("\n") if l.strip()]
            vetoes = [r for r in rows if r.get("event") == "veto"]
            self.assertTrue(vetoes, "the veto must be observable in the journal")
            self.assertIn(vetoes[0].get("outcome"), ("suppressed", "error_rate", "reverts"))
        finally:
            shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)

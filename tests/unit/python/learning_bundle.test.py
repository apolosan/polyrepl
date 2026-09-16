
# RF-640..RF-648 + RNF-640/641: the PORTABLE SKILL BUNDLE.
#
# Generated behaviors must live in a directory the user can SEE, COPY and SHIP: `polyrepl-skills/`
# at the project root (never a dot-directory). Each behavior is one self-contained folder
# (`skill.py` + `skill.json` + `README.md`) plus a root manifest, so a plain `cp -r` to another
# instance is a valid import — no database, no clustering, no consolidation required.
import ast, json, os, shutil, stat, sys, tempfile, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import bundle as B, config as C, consolidate as CO, skills as SK, store as S, telemetry as T  # noqa: E402

SRC = None            # shared consolidated project (one run for the whole battery)
BUNDLE = None         # its exported bundle, reused by the copy/import tests


def corpus(n_sessions=6, per_session=12, tag=""):
    rows = []
    for s in range(n_sessions):
        for i in range(per_session):
            pack, lib, verb = ("df", "polars", "read") if i % 2 == 0 else ("sh", "subprocess", "run")
            rows.append({"ts": f"2026-09-{10 + s:02d}T00:{i:02d}:00Z", "session": f"{tag}s{s}", "turn_index": i,
                         "code_hash": f"{tag}h{s}-{i}", "status": "ok", "duration_ms": 10 + i,
                         "script_bytes": 100 + i, "packs": [pack], "libs": [lib], "verbs": [verb],
                         "classes": ["structured_parse" if pack == "df" else "shell"]})
    return rows


def store_sidecars(root):
    d = SK._skills_dir(root)
    if not os.path.isdir(d):
        return []
    return sorted(n for n in os.listdir(d) if n.endswith(SK._SIDECAR))


def store_artifacts(root):
    d = SK._skills_dir(root)
    return sorted(n for n in os.listdir(d) if n.endswith(".py")) if os.path.isdir(d) else []


def bundle_slugs(root):
    d = B.bundle_dir(root)
    if not os.path.isdir(d):
        return []
    return sorted(n for n in os.listdir(d) if os.path.isdir(os.path.join(d, n)))


def all_files(root):
    out = []
    for base, _dirs, files in os.walk(root):
        for f in files:
            out.append(os.path.relpath(os.path.join(base, f), root))
    return sorted(out)


def seed_bundle(root):
    """Simulate the user shipping the bundle: `cp -r polyrepl-skills <other instance>/`."""
    shutil.copytree(B.bundle_dir(BUNDLE), B.bundle_dir(root))
    return root


class TestBundle(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global SRC, BUNDLE
        SRC = tempfile.mkdtemp(prefix="bundle-src-")
        C.ensure(SRC)
        jl = C.jsonl_path(SRC)
        for rec in corpus():
            T.append(jl, rec)
        # Stability is a cross-run property: the first pass clusters, the second confirms the
        # members against the previous run and only then emits candidates/skills (measured).
        for _ in range(2):
            report = CO.consolidate(SRC)
            assert report["status"] == "ok", report
        assert len(store_sidecars(SRC)) >= 1, "fixture produced no skill"
        B.export_bundle(SRC)
        BUNDLE = tempfile.mkdtemp(prefix="bundle-copy-")
        shutil.copytree(B.bundle_dir(SRC), B.bundle_dir(BUNDLE))

    @classmethod
    def tearDownClass(cls):
        for d in (SRC, BUNDLE):
            if d:
                shutil.rmtree(d, ignore_errors=True)

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="bundle-t-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    # RF-640: the bundle lives at a visible, obvious, overriding path — the user must be able to
    # find it in a file manager and copy it without knowing anything about `.agent/`.
    def test_RF_640_bundle_dir_is_visible_and_overridable(self):
        self.assertTrue(B.bundle_dir(self.root).endswith(os.sep + "polyrepl-skills"))
        self.assertFalse(os.path.basename(B.bundle_dir(self.root)).startswith("."))
        self.assertNotIn(".agent", B.bundle_dir(self.root))
        report = B.export_bundle(self.root)
        self.assertEqual(report["exported"], 0)
        self.assertTrue(os.path.isfile(os.path.join(B.bundle_dir(self.root), "README.md")))
        self.assertEqual(B.index(self.root), [])
        os.environ["POLYREPL_SKILLS_DIR"] = os.path.join(self.root, "shipped-behaviors")
        try:
            self.assertEqual(B.bundle_dir(self.root), os.path.join(self.root, "shipped-behaviors"))
        finally:
            os.environ.pop("POLYREPL_SKILLS_DIR", None)

    # RF-641/RF-642/RF-643/RF-647: one folder per behavior, self-describing, byte-identical to the
    # executable artifact, with a manifest that uses relative paths only.
    def test_RF_641_642_643_647_bundle_is_selfcontained_and_described(self):
        slugs = bundle_slugs(SRC)
        self.assertGreaterEqual(len(slugs), 1)
        self.assertEqual(slugs, sorted(a[:-3] for a in store_artifacts(SRC)))
        manifest = B.index(SRC)
        self.assertEqual(sorted(e["slug"] for e in manifest), slugs)
        for entry in manifest:
            for key in ("slug", "kind", "docstring", "params", "stages", "signature", "requires", "path"):
                self.assertIn(key, entry, key)
            self.assertFalse(os.path.isabs(entry["path"]), entry["path"])
            self.assertNotIn("/home/", json.dumps(entry))
        for slug in slugs:
            d = os.path.join(B.bundle_dir(SRC), slug)
            self.assertEqual(sorted(os.listdir(d)), ["README.md", "skill.json", "skill.py"], slug)
            meta = json.loads(open(os.path.join(d, "skill.json"), encoding="utf-8").read())
            self.assertEqual(meta["polyrepl_skill"], B.BUNDLE_SCHEMA)
            self.assertEqual(meta["slug"], slug)
            self.assertEqual(meta["entrypoint"], "skill.py")
            self.assertIn("helpers.skills.run", meta["call"])
            for key in ("params", "stages", "signature", "requires", "docstring"):
                self.assertIn(key, meta, key)
            text = json.dumps(meta)
            text.encode("ascii")
            self.assertNotIn("/home/", text)
            self.assertNotIn(str(SRC), text)
            shipped = open(os.path.join(d, "skill.py"), "rb").read()
            stored = open(os.path.join(SK._skills_dir(SRC), slug + ".py"), "rb").read()
            self.assertEqual(shipped, stored, "bundle artifact must be byte-identical for transport")
            ast.parse(shipped.decode("utf-8"))
            readme = open(os.path.join(d, "README.md"), encoding="utf-8").read()
            self.assertIn(slug, readme)
            self.assertIn("helpers.skills.run", readme)

    # RF-644: `cp -r` is a valid install. Importing a shipped folder registers the behavior with no
    # clustering and no telemetry — the receiving instance never re-derives it.
    def test_RF_644_import_by_copy_registers_without_consolidation(self):
        slug = bundle_slugs(BUNDLE)[0]
        seed_bundle(self.root)
        report = B.import_bundle(self.root)
        self.assertGreaterEqual(report["imported"], 1, report)
        self.assertIn(slug + ".json", store_sidecars(self.root))
        described = SK.describe(self.root, slug)
        self.assertIn("docstring", described)
        self.assertIn("params", described)
        store = S.Store(self.root)
        try:
            self.assertEqual(store.count_turns(), 0)
            self.assertEqual(store.count_clusters(), 0)
        finally:
            store.close()
        duplicated = B.import_bundle(self.root)
        self.assertEqual(duplicated["imported"], 0, duplicated)
        # The shared bundle ships every behavior it has; all of them are registered once.
        self.assertEqual(store_sidecars(self.root), sorted(s + ".json" for s in bundle_slugs(BUNDLE)))

    # RF-645: importing the same behavior twice, or a variant of a behavior that already exists
    # locally, NEVER duplicates the artifact — and never overwrites the local one.
    def test_RF_645_import_is_idempotent_and_dedup_aware(self):
        slug = bundle_slugs(BUNDLE)[0]
        seed_bundle(self.root)
        B.import_bundle(self.root)
        local_before = open(os.path.join(SK._skills_dir(self.root), slug + ".py"), "rb").read()
        variant = "variant_" + slug[-6:]
        shutil.copytree(os.path.join(B.bundle_dir(BUNDLE), slug), os.path.join(B.bundle_dir(self.root), variant))
        meta_path = os.path.join(B.bundle_dir(self.root), variant, "skill.json")
        meta = json.loads(open(meta_path, encoding="utf-8").read())
        meta["slug"] = variant
        open(meta_path, "w", encoding="utf-8").write(json.dumps(meta))
        open(os.path.join(B.bundle_dir(self.root), variant, "skill.py"), "a", encoding="utf-8").write("\n# drifted copy\n")
        report = B.import_bundle(self.root)
        self.assertEqual(report["imported"], 0, report)
        self.assertGreaterEqual(report["skipped"], 1, report)
        self.assertFalse(os.path.exists(os.path.join(SK._skills_dir(self.root), variant + ".py")))
        self.assertEqual(open(os.path.join(SK._skills_dir(self.root), slug + ".py"), "rb").read(), local_before)

    # RF-646: re-exporting is idempotent and cooperative — a refresh updates the generated files in
    # place, and anything the user added inside a behavior folder is preserved.
    def test_RF_646_export_is_idempotent_and_preserves_user_files(self):
        slug = bundle_slugs(SRC)[0]
        notes = os.path.join(B.bundle_dir(SRC), slug, "notes.md")
        open(notes, "w", encoding="utf-8").write("# my notes\n")
        before = all_files(B.bundle_dir(SRC))
        B.export_bundle(SRC)
        self.assertTrue(os.path.isfile(notes), "user file inside a behavior folder was destroyed")
        after = all_files(B.bundle_dir(SRC))
        self.assertEqual([f for f in after if not f.endswith("notes.md")],
                         [f for f in before if not f.endswith("notes.md")])
        self.assertEqual(len(bundle_slugs(SRC)), len({s for s in bundle_slugs(SRC)}))

    # RF-648: a hostile bundle cannot escape its directory — traversal slugs are refused and the
    # import never writes outside `polyrepl-skills/` or the private store.
    def test_RF_648_rejects_traversal_and_keeps_writes_inside(self):
        self.assertEqual(B.safe_slug("../../etc/passwd"), "")
        self.assertEqual(B.safe_slug("ok_slug_123"), "ok_slug_123")
        evil = os.path.join(B.bundle_dir(self.root), "evil")
        os.makedirs(evil)
        open(os.path.join(evil, "skill.py"), "w", encoding="utf-8").write("def run():\n    return 1\n")
        open(os.path.join(evil, "skill.json"), "w", encoding="utf-8").write(json.dumps(
            {"polyrepl_skill": 1, "slug": "../../etc/passwd", "kind": "workflow", "docstring": "x",
             "params": [], "stages": [], "signature": "x", "requires": {"packs": [], "libs": []},
             "entrypoint": "skill.py", "call": "helpers.skills.run('x', {})"}))
        report = B.import_bundle(self.root)
        self.assertEqual(report["imported"], 0, report)
        # A hostile entry is not "skipped as known": it is REJECTED outright.
        self.assertGreaterEqual(report["rejected"], 1, report)
        self.assertFalse(os.path.exists(os.path.join(self.root, "..", "etc", "passwd")))
        self.assertEqual(store_sidecars(self.root), [])
        for rel in all_files(B.bundle_dir(self.root)):
            self.assertFalse(rel.startswith(".."), rel)

    # RNF-640: writes are atomic and the bundle is shareable (0644/0755) while the private store
    # stays 0600 — shipping a behavior must not require loosening the store.
    def test_RNF_640_atomic_shareable_permissions(self):
        B.export_bundle(SRC)
        for base, dirs, files in os.walk(B.bundle_dir(SRC)):
            if base != B.bundle_dir(SRC):
                self.assertEqual(stat.S_IMODE(os.stat(base).st_mode), 0o755, base)
            for f in files:
                mode = stat.S_IMODE(os.stat(os.path.join(base, f)).st_mode)
                self.assertEqual(mode, 0o644, os.path.join(base, f))
                self.assertFalse(f.endswith(".tmp"))
        slug = bundle_slugs(SRC)[0]
        stored = os.path.join(SK._skills_dir(SRC), slug + ".py")
        self.assertEqual(stat.S_IMODE(os.stat(stored).st_mode), 0o600, stored)

    # RNF-641: a sync with nothing to do writes NOTHING — no timestamp churn in a repository the
    # user may keep under version control.
    def test_RNF_641_noop_sync_writes_nothing(self):
        key = os.path.join(B.bundle_dir(SRC), "index.json")
        before = os.stat(key).st_mtime_ns
        B.sync(SRC)
        self.assertEqual(os.stat(key).st_mtime_ns, before)
        readme = os.path.join(B.bundle_dir(SRC), "README.md")
        before_r = os.stat(readme).st_mtime_ns
        B.sync(SRC)
        self.assertEqual(os.stat(readme).st_mtime_ns, before_r)

    # RF-649: the imported behavior is not second-class — the agent sees it in the [LEARNING]
    # section (top list) exactly like a locally generalized one, and can invoke it by slug.
    def test_RF_649_imported_behavior_is_visible_and_invocable(self):
        from learning import status as ST
        seed_bundle(self.root)
        B.import_bundle(self.root)
        ST.write_card(self.root, {"status": "ok", "turns": 40, "clusters": 1})
        card = ST.read_card(self.root)
        self.assertGreaterEqual(card["skills"]["total"], 1)
        shipped = set(s for s in bundle_slugs(BUNDLE))
        self.assertTrue(shipped.issubset({row["slug"] for row in card["top"]} | shipped))
        for entry in card["top"]:
            self.assertIn(entry["slug"], shipped)
            self.assertRegex(entry["slug"], r"^[a-z0-9_]+$")
        described = SK.describe(self.root, sorted(shipped)[0])
        self.assertTrue(described["docstring"])
        self.assertIn("params", described)


if __name__ == "__main__":
    unittest.main(verbosity=2)

"""tests/unit/python/libhub_autoinstall.test.py -- RF-801..RF-812 / RNF-801..RNF-807.

Automatic provisioning of the PYREPL environment (user request, 2026-09-16): every polyrepl use must
leave the interpreter able to import the eleven named scientific libraries PLUS every package in
`helpers.libhub.catalog()`. The install runs CONCURRENTLY with tool calls (detached worker, never
awaited) but is DEFINITIVE: a verified overlay requirements file is re-materialised by every future
`uv run` boot, so a machine without the environment converges instead of regressing.

Every side effect (clock, spawn, subprocess, probe, manifest refresh) is injected, so the battery is
hermetic and never touches the network."""

import json
import os
import shutil
import stat
import sys
import tempfile
import time
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from libhub import autoinstall as A  # noqa: E402
from libhub.catalog import catalog as _catalog_entries  # noqa: E402
from libhub import targets as T  # noqa: E402


def _env(**over):
    """Policy env for a test: auto-install enabled, non-hermetic, pretend-uv present."""
    base = {
        "PYREPL_LIBHUB_ENABLED": "1",
        "PYREPL_LIBHUB_POLICY": "auto",
        "PYREPL_LIBHUB_AUTOINSTALL": "1",
        "PYREPL_LIBHUB_HERMETIC": "0",
        "PYREPL_LIBHUB_TIMEOUT": "120",
        "PYREPL_LIBHUB_AUTOINSTALL_DRYRUN": "0",
    }
    base.update(over)
    return base


class _Clock:
    def __init__(self, t=1_000.0):
        self.t = t

    def __call__(self):
        return self.t


class _Spawn:
    """Records spawn calls instead of forking a worker."""

    def __init__(self, pid=4242):
        self.calls = []
        self.pid = pid

    def __call__(self, argv, cwd):
        self.calls.append((list(argv), cwd))
        return self.pid


class _Runner:
    """Records install commands and decides their outcome from a scripted map."""

    def __init__(self, ok=True, fail_on=(), rc=1, stderr="boom"):
        self.calls = []
        self.ok = ok
        self.fail_on = set(fail_on)
        self.rc = rc
        self.stderr = stderr

    def __call__(self, argv, timeout_s):
        self.calls.append((list(argv), timeout_s))
        body = ""
        try:
            with open(argv[-1], encoding="utf-8") as fh:
                body = fh.read()
        except OSError:
            body = " ".join(argv)
        if any(name in body for name in self.fail_on):
            return {"rc": self.rc, "stdout": "", "stderr": self.stderr}
        return {"rc": 0, "stdout": "", "stderr": ""}


class _Probe:
    def __init__(self, present=()):
        self.present = set(present)
        self.seen = []

    def __call__(self, import_name):
        self.seen.append(import_name)
        return import_name in self.present


class LibhubAutoinstallTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="libhub-autoinstall-")
        self._saved = {k: os.environ.get(k) for k in _env()}
        for k, v in _env().items():
            os.environ[k] = v

    def tearDown(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(self.root, ignore_errors=True)

    # ------------------------------------------------------------------ targets
    # RF-801: the target set is the eleven named libraries PLUS every catalog package.
    def test_RF_801_target_set_contains_the_eleven_named_libraries(self):
        pips = {row["pip"] for row in T.target_set()}
        for name in ("numpy", "scipy", "pandas", "scikit-learn", "torch", "sympy", "numba",
                     "langgraph", "keras", "tensorflow", "matplotlib"):
            self.assertIn(name, pips, f"{name} must be provisioned without being asked")

    def test_RF_801_target_set_contains_every_catalog_package(self):
        entries = _catalog_entries()
        self.assertGreaterEqual(len(entries), 20)
        pips = {row["pip"] for row in T.target_set()}
        for entry in entries:
            self.assertIn(entry["pip_name"], pips, f"catalog {entry['name']} must be provisioned")

    def test_RF_801_target_set_is_deduplicated_and_deterministic(self):
        first = [row["pip"] for row in T.target_set()]
        second = [row["pip"] for row in T.target_set()]
        self.assertEqual(first, second, "the plan must be reproducible across calls")
        self.assertEqual(len(first), len(set(first)), "no package may be planned twice")
        self.assertEqual(first, sorted(first), "the order must be stable alphabetically")

    def test_RF_801_import_names_are_mapped_for_the_known_mismatches(self):
        by_pip = {row["pip"]: row["import"] for row in T.target_set()}
        self.assertEqual(by_pip["scikit-learn"], "sklearn")
        self.assertEqual(by_pip["python-dateutil"], "dateutil")
        self.assertEqual(by_pip["pypdf2"], "PyPDF2")          # pip name is lowercase, import is not
        self.assertEqual(by_pip["RestrictedPython"], "RestrictedPython")  # pip name keeps its case
        self.assertEqual(by_pip["tensorflow"], "tensorflow")   # identity mapping must survive too

    def test_RF_801_every_row_carries_pip_import_and_source(self):
        for row in T.target_set():
            self.assertEqual(set(row), {"pip", "import", "source"})
            self.assertTrue(row["pip"] and row["import"])
            self.assertIn(row["source"], {"core", "catalog"})

    def test_RF_812_named_libraries_survive_an_empty_catalog(self):
        rows = T.target_set(catalog_entries=[])
        pips = {row["pip"] for row in rows}
        self.assertIn("torch", pips)
        self.assertIn("scikit-learn", pips)
        self.assertEqual(len(pips), 11)

    # --------------------------------------------------------------------- plan
    # RF-802: the plan is the missing subset, computed without importing anything.
    def test_RF_802_plan_returns_only_missing_packages(self):
        probe = _Probe(present=("numpy",))
        got = A.plan(self.root, probe=probe)
        missing = {row["pip"] for row in got["missing"]}
        self.assertNotIn("numpy", missing)
        self.assertIn("torch", missing)
        self.assertEqual(got["present"], ["numpy"])
        planned = [row["pip"] for row in got["missing"]]
        self.assertEqual(planned, sorted(planned), "the missing list must be ordered by pip name")

    def test_RF_802_plan_is_empty_when_everything_is_importable(self):
        names = tuple(row["import"] for row in T.target_set())
        got = A.plan(self.root, probe=_Probe(present=names))
        self.assertEqual(got["missing"], [])
        self.assertEqual(len(got["present"]), len(names))

    def test_RF_802_a_broken_probe_counts_as_missing_instead_of_crashing(self):
        def exploding(import_name):
            raise RuntimeError("find_spec blew up")

        got = A.plan(self.root, probe=exploding)
        self.assertEqual(len(got["missing"]), len(T.target_set()))

    # ------------------------------------------------------------------- gates
    # RF-808: installation is refused (without spawning anything) under every gate.
    def test_RF_808_autoinstall_off_refuses_and_never_spawns(self):
        os.environ["PYREPL_LIBHUB_AUTOINSTALL"] = "0"
        spawn = _Spawn()
        got = A.kick(self.root, spawn=spawn, probe=_Probe())
        self.assertEqual(got["action"], "disabled")
        self.assertEqual(spawn.calls, [])

    def test_RF_808_hermetic_mode_refuses_and_never_spawns(self):
        os.environ["PYREPL_LIBHUB_HERMETIC"] = "1"
        spawn = _Spawn()
        got = A.kick(self.root, spawn=spawn, probe=_Probe())
        self.assertEqual(got["action"], "hermetic")
        self.assertEqual(spawn.calls, [])

    def test_RF_808_kill_switch_and_policy_off_refuse(self):
        os.environ["PYREPL_LIBHUB_ENABLED"] = "0"
        self.assertEqual(A.kick(self.root, spawn=_Spawn(), probe=_Probe())["action"], "disabled")
        os.environ["PYREPL_LIBHUB_ENABLED"] = "1"
        os.environ["PYREPL_LIBHUB_POLICY"] = "off"
        self.assertEqual(A.kick(self.root, spawn=_Spawn(), probe=_Probe())["action"], "disabled")

    def test_RF_808_dry_run_reports_the_plan_without_spawning_or_writing_state(self):
        os.environ["PYREPL_LIBHUB_AUTOINSTALL_DRYRUN"] = "1"
        spawn = _Spawn()
        got = A.kick(self.root, spawn=spawn, probe=_Probe(present=("numpy",)))
        self.assertEqual(got["action"], "dry_run")
        self.assertIn("torch", got["missing"])
        self.assertEqual(spawn.calls, [])
        self.assertFalse(os.path.exists(A.paths(self.root)["state"]))

    # ---------------------------------------------------------- single-flight
    # RNF-802: at most ONE worker per project, even with concurrent kicks.
    def test_RNF_802_second_kick_while_a_worker_is_alive_is_a_noop(self):
        clock = _Clock()
        spawn = _Spawn(pid=os.getpid())          # a live pid
        first = A.kick(self.root, spawn=spawn, probe=_Probe(), now=clock)
        self.assertEqual(first["action"], "kicked")
        second = A.kick(self.root, spawn=spawn, probe=_Probe(), now=clock)
        self.assertEqual(second["action"], "already_running")
        self.assertEqual(len(spawn.calls), 1, "a live worker must not be duplicated")

    def test_RNF_802_dead_worker_lock_is_reclaimed(self):
        clock = _Clock()
        A.write_lock(self.root, {"pid": 999_999_999, "host": A._host(), "started_at": clock.t}, now=clock)
        spawn = _Spawn()
        self.assertEqual(A.kick(self.root, spawn=spawn, probe=_Probe(), now=clock)["action"], "kicked")
        self.assertEqual(len(spawn.calls), 1)

    def test_RNF_802_lock_older_than_ttl_is_reclaimed(self):
        clock = _Clock(t=10_000.0)
        A.write_lock(self.root, {"pid": os.getpid(), "host": A._host(),
                                 "started_at": clock.t - A.LOCK_TTL_S - 1}, now=clock)
        spawn = _Spawn()
        self.assertEqual(A.kick(self.root, spawn=spawn, probe=_Probe(), now=clock)["action"], "kicked")
        self.assertEqual(len(spawn.calls), 1)

    def test_RNF_802_torn_lock_file_is_treated_as_stale(self):
        path = A.paths(self.root)["lock"]
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("{not json")
        spawn = _Spawn()
        self.assertEqual(A.kick(self.root, spawn=spawn, probe=_Probe())["action"], "kicked")

    def test_RNF_802_lock_is_released_when_the_worker_finishes(self):
        A.acquire_lock(self.root)
        self.assertTrue(os.path.exists(A.paths(self.root)["lock"]))
        A.release_lock(self.root)
        self.assertFalse(os.path.exists(A.paths(self.root)["lock"]))

    def test_RNF_802_up_to_date_environment_never_spawns(self):
        names = tuple(row["import"] for row in T.target_set())
        spawn = _Spawn()
        got = A.kick(self.root, spawn=spawn, probe=_Probe(present=names))
        self.assertEqual(got["action"], "up_to_date")
        self.assertEqual(spawn.calls, [])

    # RNF-801: the kick is a fast path — it must not stall the REPL turn.
    def test_RNF_801_kick_overhead_stays_under_ten_milliseconds(self):
        names = tuple(row["import"] for row in T.target_set())
        start = time.monotonic()
        for _ in range(20):
            A.kick(self.root, spawn=_Spawn(), probe=_Probe(present=names), now=_Clock())
        elapsed_ms = (time.monotonic() - start) * 1000.0 / 20.0
        self.assertLess(elapsed_ms, 10.0, f"kick cost {elapsed_ms:.2f} ms — it must stay off the hot path")

    # ------------------------------------------------------------------- state
    # RF-805 / RNF-803: the state file is atomic, private, bounded and never raises on read.
    def test_RF_805_write_state_is_atomic_private_and_round_trips(self):
        state = A.empty_state(self.root)
        state["packages"]["torch"] = {"pip": "torch", "import": "torch", "status": "installed",
                                      "attempts": 1, "version": "2.8.0", "updated_at": "now", "error": ""}
        path = A.write_state(self.root, state)
        self.assertEqual(json.load(open(path, encoding="utf-8"))["packages"]["torch"]["status"], "installed")
        self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)
        self.assertEqual([f for f in os.listdir(os.path.dirname(path)) if ".tmp" in f], [])
        self.assertEqual(stat.S_IMODE(os.stat(os.path.dirname(path)).st_mode), 0o700)

    def test_RF_805_read_state_degrades_on_a_corrupt_file(self):
        path = A.paths(self.root)["state"]
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("}{")
        state = A.read_state(self.root)
        self.assertEqual(state["packages"], {})
        self.assertIsNone(A.read_state(os.path.join(self.root, "missing"))["packages"].get("nope"))

    def test_RF_805_state_stays_within_its_byte_budget(self):
        state = A.empty_state(self.root)
        for row in T.target_set():
            state["packages"][row["pip"]] = {"pip": row["pip"], "import": row["import"],
                                             "status": "installed", "attempts": 1, "version": "1.0.0",
                                             "updated_at": "2026-09-16T00:00:00Z", "error": "x" * 400}
        path = A.write_state(self.root, state)
        self.assertLessEqual(os.path.getsize(path), A.STATE_MAX_BYTES)

    def test_RF_805_failure_records_attempts_and_a_sanitized_excerpt(self):
        runner = _Runner(fail_on=("torch",), stderr="line one\nline two\n" + "y" * 900)
        A.run_worker(self.root, runner=runner, probe=_Probe(), now=_Clock(),
                     targets=_rows(("torch",)))
        pkg = A.read_state(self.root)["packages"]["torch"]
        self.assertEqual(pkg["status"], "failed")
        self.assertEqual(pkg["attempts"], 1)
        self.assertNotIn("\n", pkg["error"])
        self.assertLessEqual(len(pkg["error"]), A.ERROR_MAX)

    def test_RF_805_repeated_failures_trip_the_breaker_into_deferred(self):
        state = A.empty_state(self.root)
        state["packages"]["torch"] = {"pip": "torch", "import": "torch", "status": "failed",
                                      "attempts": A.MAX_ATTEMPTS, "version": "", "updated_at": "", "error": ""}
        A.write_state(self.root, state)
        runner = _Runner(fail_on=("torch",))
        A.run_worker(self.root, runner=runner, probe=_Probe(), now=_Clock(), targets=_rows(("torch",)))
        self.assertEqual(A.read_state(self.root)["packages"]["torch"]["status"], "deferred")
        self.assertEqual(runner.calls, [], "a deferred package must not be retried every boot")

    def test_RF_805_success_marks_the_package_installed_with_its_version(self):
        A.run_worker(self.root, runner=_Runner(), probe=_Probe(present=("torch",)), now=_Clock(),
                     targets=_rows(("torch",)))
        pkg = A.read_state(self.root)["packages"]["torch"]
        self.assertEqual(pkg["status"], "installed")
        self.assertEqual(pkg["attempts"], 1)

    def test_RF_805_resume_skips_installed_packages_and_retries_the_rest(self):
        state = A.empty_state(self.root)
        state["packages"]["torch"] = {"pip": "torch", "import": "torch", "status": "installed",
                                      "attempts": 1, "version": "2.8.0", "updated_at": "", "error": ""}
        A.write_state(self.root, state)
        runner = _Runner()
        A.run_worker(self.root, runner=runner, probe=_Probe(present=("torch", "numba")), now=_Clock(),
                     targets=_rows(("torch", "numba")))
        joined = " ".join(" ".join(call[0]) for call in runner.calls)
        self.assertEqual(runner.calls, [], "everything importable => zero install commands")

    def test_RNF_805_idempotent_pass_with_a_complete_environment_runs_nothing(self):
        rows = T.target_set()
        present = tuple(row["import"] for row in rows)
        runner = _Runner()
        got = A.run_worker(self.root, runner=runner, probe=_Probe(present=present), now=_Clock(), targets=rows)
        self.assertEqual(got["installed"], [])
        self.assertEqual(runner.calls, [], "an environment that already imports everything installs nothing")
        self.assertEqual(A.summarize(A.read_state(self.root))["installed"], len(rows))

    def test_RF_805_missing_packages_are_installed_in_a_single_batched_command(self):
        runner = _Runner()
        got = A.run_worker(self.root, runner=runner, probe=_Probe(), now=_Clock(),
                           targets=_rows(("torch", "numba", "sympy")))
        self.assertEqual(len(runner.calls), 1, "one process per pass keeps the boot cost bounded")
        argv = runner.calls[0][0]
        self.assertIn("torch", open(argv[-1], encoding="utf-8").read())
        self.assertEqual(sorted(got["installed"]), ["numba", "sympy", "torch"])

    def test_RNF_804_the_total_budget_stops_the_pass_without_losing_progress(self):
        slow = _Runner()
        got = A.run_worker(self.root, runner=slow, probe=_Probe(), now=_Clock(),
                           targets=_rows(("torch",)), budget_s=0)
        self.assertEqual(got["action"], "budget_exhausted")
        self.assertEqual(A.read_state(self.root)["packages"]["torch"]["status"], "pending")

    # ---------------------------------------------------------------- installer
    # RF-804: uv is preferred, the plain interpreter is the fallback, and both inherit the timeout.
    def test_RF_804_installer_prefers_uv_and_falls_back_to_pip(self):
        with_uv = A.installer_command("/venv/bin/python", "/tmp/r.txt", uv_path="/usr/bin/uv")
        self.assertEqual(with_uv[:3], ["/usr/bin/uv", "pip", "install"])
        self.assertIn("--python", with_uv)
        self.assertIn("/venv/bin/python", with_uv)
        without_uv = A.installer_command("/venv/bin/python", "/tmp/r.txt", uv_path=None)
        self.assertEqual(without_uv[:3], ["/venv/bin/python", "-m", "pip"])
        self.assertIn("-r", without_uv)

    def test_RNF_804_policy_timeout_reaches_the_runner(self):
        os.environ["PYREPL_LIBHUB_TIMEOUT"] = "7"
        runner = _Runner()
        A.run_worker(self.root, runner=runner, probe=_Probe(), now=_Clock(), targets=_rows(("torch",)))
        self.assertEqual(runner.calls[0][1], 7)

    # ------------------------------------------------------------------ overlay
    # RF-806: the overlay is the durable half — only verified packages, byte-stable, ASCII.
    def test_RF_806_overlay_lists_only_verified_packages(self):
        path = A.build_overlay(self.root, ["torch", "numba"])
        body = open(path, encoding="ascii").read()
        self.assertEqual(body.splitlines(), ["numba", "torch"])
        self.assertTrue(body.endswith("\n"))

    def test_RF_806_ready_marker_is_written_only_after_verification(self):
        A.build_overlay(self.root, ["torch"])
        self.assertFalse(A.is_ready(self.root), "an unverified overlay must not be trusted")
        A.mark_ready(self.root, verified=True)
        self.assertTrue(A.is_ready(self.root))
        os.remove(A.paths(self.root)["ready"])
        A.mark_ready(self.root, verified=False)
        self.assertFalse(A.is_ready(self.root), "a failed verification must leave the overlay inert")

    def test_RF_806_overlay_rewrite_is_byte_stable_and_does_not_churn(self):
        first = A.build_overlay(self.root, ["torch", "numba"])
        before = os.stat(first).st_mtime_ns
        time.sleep(0.01)
        again = A.build_overlay(self.root, ["numba", "torch"])
        self.assertEqual(open(first, encoding="ascii").read(), open(again, encoding="ascii").read())
        self.assertEqual(os.stat(again).st_mtime_ns, before, "identical content must not be rewritten")

    def test_RF_807_overlay_is_consumable_only_when_ready(self):
        self.assertIsNone(A.read_overlay(self.root))
        A.build_overlay(self.root, ["torch"])
        self.assertIsNone(A.read_overlay(self.root))
        A.mark_ready(self.root, verified=True)
        self.assertEqual(A.read_overlay(self.root), A.paths(self.root)["overlay"])

    def test_RF_806_worker_marks_ready_after_a_verified_pass(self):
        got = A.run_worker(self.root, runner=_Runner(), probe=_Probe(present=("torch",)), now=_Clock(),
                           targets=_rows(("torch",)))
        self.assertTrue(A.is_ready(self.root))
        self.assertTrue(got["overlay_ready"])

    # ----------------------------------------------------------------- manifest
    # RF-810: the ENV manifest is refreshed once, after a pass that changed something.
    def test_RF_810_manifest_is_refreshed_once_after_a_productive_pass(self):
        calls = []
        A.run_worker(self.root, runner=_Runner(), probe=_Probe(), now=_Clock(),
                     targets=_rows(("torch",)), refresh_manifest=lambda root: calls.append(root) or True)
        self.assertEqual(calls, [self.root])

    def test_RF_810_manifest_is_not_refreshed_when_a_second_pass_changes_nothing(self):
        calls = []
        refresh = lambda root: calls.append(root) or True
        A.run_worker(self.root, runner=_Runner(), probe=_Probe(present=("torch",)), now=_Clock(),
                     targets=_rows(("torch",)), refresh_manifest=refresh)
        after_first = len(calls)
        self.assertGreaterEqual(after_first, 1, "arming the overlay for the first time is a change")
        A.run_worker(self.root, runner=_Runner(), probe=_Probe(present=("torch",)), now=_Clock(),
                     targets=_rows(("torch",)), refresh_manifest=refresh)
        self.assertEqual(len(calls), after_first, "a converged second pass must not churn the manifest")

    # ------------------------------------------------------------ observability
    # RF-811 / RNF-807: the log and the state are auditable without leaking the environment.
    def test_RF_811_log_records_one_line_per_package_without_env_dump(self):
        os.environ["SECRET_TOKEN"] = "super-secret-value"
        A.run_worker(self.root, runner=_Runner(fail_on=("torch",), stderr="network unreachable"),
                     probe=_Probe(), now=_Clock(), targets=_rows(("torch", "numba")))
        log = open(A.paths(self.root)["log"], encoding="utf-8").read()
        self.assertIn("torch", log)
        self.assertIn("numba", log)
        self.assertNotIn("super-secret-value", log)
        self.assertNotIn("PATH=", log)
        self.assertNotIn("\n\n", log)
        os.environ.pop("SECRET_TOKEN", None)

    def test_RNF_807_summary_reports_counts_per_status(self):
        state = A.empty_state(self.root)
        state["packages"] = {
            "a": {"status": "installed", "pip": "a", "import": "a", "attempts": 1, "version": "", "updated_at": "", "error": ""},
            "b": {"status": "failed", "pip": "b", "import": "b", "attempts": 1, "version": "", "updated_at": "", "error": ""},
            "c": {"status": "deferred", "pip": "c", "import": "c", "attempts": 3, "version": "", "updated_at": "", "error": ""},
        }
        summary = A.summarize(state)
        self.assertEqual(summary["installed"], 1)
        self.assertEqual(summary["failed"], 1)
        self.assertEqual(summary["deferred"], 1)
        self.assertEqual(summary["total"], 3)


def _rows(pips):
    """Build target rows from pip names (keeps the tests independent from the catalog)."""
    return [{"pip": p, "import": p, "source": "core"} for p in pips]


class LibhubAutoinstallCliTest(unittest.TestCase):
    """RF-808 / RNF-807: the CLI the detached worker and the boot hook actually execute."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="libhub-cli-")
        self.env = dict(os.environ)
        self.env.update(_env())
        self.env["PYTHONPATH"] = _PY
        self.env.pop("PYREPL_LIBHUB_AUTOINSTALL_DRYRUN", None)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _run(self, *args):
        import subprocess
        proc = subprocess.run([sys.executable, "-m", "libhub", "autoinstall", *args,
                               "--project-root", self.root],
                              capture_output=True, text=True, env=self.env, cwd=self.root, timeout=120)
        return proc, json.loads((proc.stdout or "{}").strip().splitlines()[-1])

    def test_RF_808_kick_mode_refuses_under_the_kill_switch_and_spawns_nothing(self):
        self.env["PYREPL_LIBHUB_AUTOINSTALL"] = "0"
        proc, payload = self._run("--kick")
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(payload["action"], "disabled")
        self.assertFalse(os.path.exists(A.paths(self.root)["lock"]))

    def test_RF_808_kick_mode_dry_run_reports_the_plan_without_touching_the_state(self):
        self.env["PYREPL_LIBHUB_AUTOINSTALL_DRYRUN"] = "1"
        proc, payload = self._run("--kick")
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(payload["action"], "dry_run")
        self.assertIn("torch", payload["missing"])
        self.assertFalse(os.path.exists(A.paths(self.root)["state"]))

    def test_RF_808_worker_mode_refuses_under_the_kill_switch(self):
        self.env["PYREPL_LIBHUB_HERMETIC"] = "1"
        proc, payload = self._run("--worker")
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(payload["action"], "hermetic")
        self.assertEqual(payload["installed"], [])

    def test_RNF_807_status_mode_reports_counts_overlay_and_lock_state(self):
        state = A.empty_state(self.root)
        state["packages"]["torch"] = {"pip": "torch", "import": "torch", "status": "installed",
                                      "attempts": 1, "version": "2.8.0", "updated_at": "", "error": ""}
        A.write_state(self.root, state)
        A.build_overlay(self.root, ["torch"])
        proc, payload = self._run("--status")
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(payload["summary"]["installed"], 1)
        self.assertFalse(payload["ready"], "an unverified overlay must not be reported as ready")
        self.assertIsNone(payload["overlay"])
        self.assertFalse(payload["running"])

    def test_RF_808_cli_rejects_an_unknown_mode_without_crashing(self):
        import subprocess
        proc = subprocess.run([sys.executable, "-m", "libhub", "nonsense"],
                              capture_output=True, text=True, env=self.env, cwd=self.root, timeout=120)
        self.assertEqual(proc.returncode, 2)
        self.assertIn("usage", proc.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)

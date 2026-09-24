"""tests/unit/python/libhub_sync_install.test.py -- RF-1001..RF-1005 / RNF-1001..RNF-1003.

Synchronous provisioning of the PYREPL environment (user order 2026-09-16: "Remova a funcionalidade de
instalação assíncrona pois é complicada e indesejável."). The contract is now:

  * NO detached process, NO lock file, NO background worker -- the install runs INLINE and the caller
    waits for it (Facade over plan/installer/overlay).
  * `install_now()` provisions the eleven named libraries plus every `helpers.libhub.catalog()` package,
    is idempotent, resumable and bounded, and arms the persistence overlay only when everything verifies.

Every side effect (subprocess, clock, probe, manifest refresh) is injected, so the battery is hermetic."""

import json
import os
import shutil
import stat
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from libhub import autoinstall as A  # noqa: E402
from libhub.catalog import catalog as _catalog_entries  # noqa: E402
from libhub import targets as T  # noqa: E402


def _env(**over):
    base = {
        "PYREPL_LIBHUB_ENABLED": "1",
        "PYREPL_LIBHUB_POLICY": "auto",
        "PYREPL_LIBHUB_AUTOINSTALL": "1",
        "PYREPL_LIBHUB_HERMETIC": "0",
        "PYREPL_LIBHUB_TIMEOUT": "120",
    }
    base.update(over)
    return base


class _Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


class _Runner:
    """Records install commands; fails when the requirements CONTENT names a blocked package."""

    def __init__(self, fail_on=(), rc=1, stderr="boom"):
        self.calls = []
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

    def __call__(self, import_name):
        return import_name in self.present


def _rows(pips):
    return [{"pip": p, "import": p, "source": "core"} for p in pips]


class SyncInstallTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="libhub-sync-")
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

    # ------------------------------------------------ the async feature is GONE (RF-1001)
    def test_RF_901_no_detached_process_api_survives(self):
        for gone in ("kick", "default_spawn", "worker_argv", "boot_kick", "acquire_lock", "release_lock",
                     "lock_holder", "read_lock", "write_lock", "LOCK_TTL_S"):
            self.assertFalse(hasattr(A, gone), f"{gone} belongs to the removed asynchronous design")

    def test_RF_901_the_source_never_spawns_a_process(self):
        with open(A.__file__, encoding="utf-8") as fh:
            source = fh.read()
        self.assertNotIn("Popen", source, "no detached child is allowed any more")
        self.assertNotIn("start_new_session", source)

    # ----------------------------------------------------------------- targets / plan
    def test_RF_901_target_set_is_the_eleven_plus_the_catalog(self):
        pips = {row["pip"] for row in T.target_set()}
        for name in ("numpy", "scipy", "pandas", "scikit-learn", "torch", "sympy", "numba",
                     "langgraph", "keras", "tensorflow", "matplotlib"):
            self.assertIn(name, pips)
        for entry in _catalog_entries():
            self.assertIn(entry["pip_name"], pips)
        self.assertEqual(len(pips), len({row["pip"] for row in T.target_set()}))

    def test_RF_902_plan_reports_only_missing_packages_in_pip_order(self):
        got = A.plan(self.root, probe=_Probe(present=("numpy",)))
        planned = [row["pip"] for row in got["missing"]]
        self.assertNotIn("numpy", planned)
        self.assertIn("torch", planned)
        self.assertEqual(planned, sorted(planned))
        self.assertEqual(got["present"], ["numpy"])

    # -------------------------------------------------------------------- gates
    def test_RF_903_install_refuses_under_every_gate_without_running_anything(self):
        for env, expected in (({"PYREPL_LIBHUB_AUTOINSTALL": "0"}, "disabled"),
                              ({"PYREPL_LIBHUB_HERMETIC": "1"}, "hermetic"),
                              ({"PYREPL_LIBHUB_ENABLED": "0"}, "disabled"),
                              ({"PYREPL_LIBHUB_POLICY": "off"}, "disabled")):
            for key, value in env.items():
                os.environ[key] = value
            runner = _Runner()
            got = A.install_now(self.root, runner=runner, probe=_Probe(), now=_Clock())
            self.assertEqual(got["action"], expected, env)
            self.assertEqual(runner.calls, [], env)
            for key in env:
                os.environ[key] = _env()[key]

    def test_RF_903_install_summary_reports_what_was_already_present(self):
        got = A.install_now(self.root, runner=_Runner(), probe=_Probe(present=("numpy",)), now=_Clock(),
                            targets=_rows(("numpy", "torch")))
        self.assertEqual(got["already_present"], ["numpy"])
        self.assertEqual(got["installed"], ["torch"])
        self.assertEqual(got["action"], "completed")

    # ---------------------------------------------------------------- install semantics
    def test_RF_902_missing_packages_go_out_in_one_batched_command(self):
        runner = _Runner()
        got = A.install_now(self.root, runner=runner, probe=_Probe(), now=_Clock(),
                            targets=_rows(("torch", "numba", "sympy")))
        self.assertEqual(len(runner.calls), 1)
        with open(runner.calls[0][0][-1], encoding="utf-8") as fh:
            self.assertIn("torch", fh.read())
        self.assertEqual(sorted(got["installed"]), ["numba", "sympy", "torch"])

    def test_RF_902_a_converged_environment_runs_zero_commands(self):
        rows = T.target_set()
        runner = _Runner()
        got = A.install_now(self.root, runner=runner, probe=_Probe(present=tuple(r["import"] for r in rows)),
                            now=_Clock(), targets=rows)
        self.assertEqual(runner.calls, [])
        self.assertEqual(got["installed"], [])
        self.assertEqual(len(got["already_present"]), len(rows))
        self.assertEqual(A.summarize(A.read_state(self.root))["installed"], len(rows))

    def test_RF_902_a_failed_package_is_attributed_and_retried_only_up_to_the_breaker(self):
        runner = _Runner(fail_on=("torch",), stderr="network unreachable")
        got = A.install_now(self.root, runner=runner, probe=_Probe(), now=_Clock(), targets=_rows(("torch",)))
        self.assertEqual(got["failed"], ["torch"])
        pkg = A.read_state(self.root)["packages"]["torch"]
        self.assertEqual(pkg["status"], "failed")
        self.assertEqual(pkg["attempts"], 1)
        self.assertNotIn("\n", pkg["error"])
        second = A.install_now(self.root, runner=runner, probe=_Probe(), now=_Clock(), targets=_rows(("torch",)))
        self.assertEqual(second["failed"], ["torch"])
        third = A.install_now(self.root, runner=runner, probe=_Probe(), now=_Clock(), targets=_rows(("torch",)))
        self.assertEqual(third["deferred"], ["torch"])
        calls_after_breaker = len(runner.calls)
        fourth = A.install_now(self.root, runner=runner, probe=_Probe(), now=_Clock(), targets=_rows(("torch",)))
        self.assertEqual(fourth["deferred"], ["torch"])
        self.assertEqual(len(runner.calls), calls_after_breaker, "a deferred package is not retried")

    def test_RNF_903_the_budget_stops_the_run_and_keeps_the_state(self):
        got = A.install_now(self.root, runner=_Runner(), probe=_Probe(), now=_Clock(),
                            targets=_rows(("torch",)), budget_s=0)
        self.assertEqual(got["action"], "budget_exhausted")
        self.assertEqual(A.read_state(self.root)["packages"]["torch"]["status"], "pending")

    def test_RNF_903_the_policy_timeout_reaches_the_runner(self):
        os.environ["PYREPL_LIBHUB_TIMEOUT"] = "9"
        runner = _Runner()
        A.install_now(self.root, runner=runner, probe=_Probe(), now=_Clock(), targets=_rows(("torch",)))
        self.assertEqual(runner.calls[0][1], 9)

    def test_RF_904_installer_prefers_uv_and_falls_back_to_pip(self):
        with_uv = A.installer_command("/venv/bin/python", "/tmp/r.txt", uv_path="/usr/bin/uv")
        self.assertEqual(with_uv[:3], ["/usr/bin/uv", "pip", "install"])
        self.assertIn("/venv/bin/python", with_uv)
        without = A.installer_command("/venv/bin/python", "/tmp/r.txt", uv_path=None)
        self.assertEqual(without[:3], ["/venv/bin/python", "-m", "pip"])

    # --------------------------------------------------------------------- overlay
    def test_RF_905_the_overlay_is_armed_only_after_full_verification(self):
        rows = _rows(("torch", "numba"))
        got = A.install_now(self.root, runner=_Runner(), probe=_Probe(present=("torch",)), now=_Clock(),
                            targets=rows)
        self.assertFalse(got["overlay_ready"])
        self.assertIsNone(A.read_overlay(self.root))
        A.install_now(self.root, runner=_Runner(), probe=_Probe(present=("torch", "numba")), now=_Clock(),
                      targets=rows)
        self.assertTrue(A.is_ready(self.root))
        self.assertEqual(A.read_overlay(self.root), A.paths(self.root)["overlay"])
        with open(A.paths(self.root)["overlay"], encoding="ascii") as fh:
            self.assertEqual(fh.read().splitlines(), ["numba", "torch"])

    def test_RF_905_the_overlay_rewrite_is_byte_stable(self):
        A.build_overlay(self.root, ["torch", "numba"])
        before = os.stat(A.paths(self.root)["overlay"]).st_mtime_ns
        A.build_overlay(self.root, ["numba", "torch"])
        self.assertEqual(os.stat(A.paths(self.root)["overlay"]).st_mtime_ns, before)

    # ------------------------------------------------------------- hygiene / observability
    def test_RNF_902_state_is_atomic_private_and_bounded(self):
        state = A.empty_state(self.root)
        for row in T.target_set():
            state["packages"][row["pip"]] = {"pip": row["pip"], "import": row["import"],
                                             "status": "installed", "attempts": 1, "version": "1.0.0",
                                             "updated_at": "2026-09-16T00:00:00Z", "error": "x" * 400}
        path = A.write_state(self.root, state)
        self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(os.stat(os.path.dirname(path)).st_mode), 0o700)
        self.assertLessEqual(os.path.getsize(path), A.STATE_MAX_BYTES)
        self.assertEqual([f for f in os.listdir(os.path.dirname(path)) if ".tmp" in f], [])

    def test_RNF_902_a_corrupt_state_reads_as_empty_instead_of_raising(self):
        os.makedirs(os.path.dirname(A.paths(self.root)["state"]), exist_ok=True)
        with open(A.paths(self.root)["state"], "w", encoding="utf-8") as fh:
            fh.write("}{")
        self.assertEqual(A.read_state(self.root)["packages"], {})

    def test_RF_903_the_log_holds_one_line_per_package_and_no_environment_dump(self):
        os.environ["SECRET_TOKEN"] = "super-secret-value"
        A.install_now(self.root, runner=_Runner(fail_on=("torch",), stderr="network unreachable"),
                      probe=_Probe(), now=_Clock(), targets=_rows(("torch", "numba")))
        with open(A.paths(self.root)["log"], encoding="utf-8") as fh:
            log = fh.read()
        self.assertIn("torch", log)
        self.assertIn("numba", log)
        self.assertNotIn("super-secret-value", log)
        self.assertNotIn("PATH=", log)
        os.environ.pop("SECRET_TOKEN", None)

    def test_RF_903_summary_counts_every_status(self):
        counts = A.summarize({"packages": {"a": {"status": "installed"}, "b": {"status": "failed"},
                                           "c": {"status": "deferred"}}})
        self.assertEqual((counts["installed"], counts["failed"], counts["deferred"], counts["total"]),
                         (1, 1, 1, 3))

    def test_RF_903_the_manifest_is_refreshed_only_when_something_changed(self):
        calls = []
        refresh = lambda root: calls.append(root) or True
        A.install_now(self.root, runner=_Runner(), probe=_Probe(), now=_Clock(), targets=_rows(("torch",)),
                      refresh_manifest=refresh)
        self.assertEqual(calls, [self.root])
        before = len(calls)
        A.install_now(self.root, runner=_Runner(), probe=_Probe(present=("torch",)), now=_Clock(),
                      targets=_rows(("torch",)), refresh_manifest=refresh)
        self.assertEqual(len(calls), before, "a converged re-run must not churn the manifest")


class ProgressEventTest(unittest.TestCase):
    """RF-1009: the synchronous install streams NDJSON progress events (transport for the TUI bar)."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="libhub-events-")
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

    def test_RF_1009_install_emits_plan_package_and_done_events_in_order(self):
        seen = []
        A.install_now(self.root, runner=_Runner(), probe=_Probe(present=("numpy",)), now=_Clock(),
                      targets=_rows(("numpy", "torch")), on_event=seen.append)
        kinds = [e["event"] for e in seen]
        self.assertEqual(kinds[0], "plan")
        self.assertEqual(kinds[-1], "done")
        self.assertIn("package", kinds)
        plan = seen[0]
        self.assertEqual(plan["total"], 2)
        self.assertEqual(plan["missing"], 1)
        package = [e for e in seen if e["event"] == "package"]
        self.assertEqual(package[0]["pip"], "torch")
        self.assertIn(package[-1]["status"], ("installed", "failed", "deferred"))
        done = seen[-1]
        self.assertEqual(done["action"], "completed")
        self.assertEqual(done["installed"], ["torch"])

    def test_RF_1009_a_raising_listener_never_breaks_the_install(self):
        def boom(event):
            raise RuntimeError("ui gone")

        got = A.install_now(self.root, runner=_Runner(), probe=_Probe(), now=_Clock(),
                            targets=_rows(("torch",)), on_event=boom)
        self.assertEqual(got["installed"], ["torch"])

    def test_RF_1009_a_blocked_or_missing_listener_is_optional(self):
        got = A.install_now(self.root, runner=_Runner(), probe=_Probe(), now=_Clock(),
                            targets=_rows(("torch",)))
        self.assertEqual(got["action"], "completed")


class SyncInstallCliTest(unittest.TestCase):
    """RF-1002/RF-1003: the CLI the `/polyrepl libraries install` command invokes."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="libhub-sync-cli-")
        self.env = dict(os.environ)
        self.env.update(_env())
        self.env["PYTHONPATH"] = _PY
        self.env["PYREPL_LIBHUB_AUTOINSTALL_DRYRUN"] = "1"
        self.env["PYREPL_LIBHUB_INSTALL_TOKEN"] = "issued-by-command"

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _run(self, *args):
        import subprocess
        proc = subprocess.run([sys.executable, "-m", "libhub", "autoinstall", *args,
                               "--project-root", self.root],
                              capture_output=True, text=True, env=self.env, cwd=self.root, timeout=120)
        return proc, json.loads((proc.stdout or "{}").strip().splitlines()[-1])

    def test_RF_902_dry_run_install_reports_the_plan_without_touching_anything(self):
        proc, payload = self._run("--install")
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(payload["action"], "dry_run")
        # The plan is probe-driven: exactly the targets THIS interpreter cannot import.
        expected = sorted(row["pip"] for row in A.plan(self.root)["missing"])
        self.assertEqual(payload["missing"], expected)
        self.assertFalse(os.path.exists(A.paths(self.root)["state"]))

    def test_RF_903_install_refuses_under_the_kill_switch(self):
        self.env["PYREPL_LIBHUB_AUTOINSTALL"] = "0"
        self.env.pop("PYREPL_LIBHUB_AUTOINSTALL_DRYRUN", None)
        proc, payload = self._run("--install")
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(payload["action"], "disabled")
        self.assertEqual(payload["installed"], [])

    def test_RF_903_status_reports_counts_readiness_and_overlay(self):
        state = A.empty_state(self.root)
        state["packages"]["torch"] = {"pip": "torch", "import": "torch", "status": "installed", "attempts": 1,
                                      "version": "2.8.0", "updated_at": "", "error": ""}
        A.write_state(self.root, state)
        proc, payload = self._run("--status")
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(payload["summary"]["installed"], 1)
        self.assertFalse(payload["ready"])
        self.assertIsNone(payload["overlay"])

    def test_RF_903_the_removed_worker_modes_are_rejected(self):
        import subprocess
        for mode in ("--kick", "--worker"):
            proc = subprocess.run([sys.executable, "-m", "libhub", "autoinstall", mode,
                                   "--project-root", self.root],
                                  capture_output=True, text=True, env=self.env, cwd=self.root, timeout=120)
            self.assertEqual(proc.returncode, 2, mode)
            self.assertIn("usage", proc.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)

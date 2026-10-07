// helpers/schedule.js — in-process job registry mirroring the Python `schedule` pack.
// The registry lives in the session process, so a job survives turns but not a reload.
(function () {
  const jobs = [];
  let seq = 0;

  helpers.def("schedule", "every", "Register a job that is due every N seconds. Returns the job id.",
    [{ name: "seconds", type: "number", required: true }, { name: "name" }],
    function (a) {
      const interval = Math.max(0, Math.floor(a.seconds));
      const id = "job" + (++seq);
      jobs.push({ id, name: a.name || id, interval_s: interval, runs: 0, next_due_ms: Date.now() + interval * 1000 });
      return id;
    });
  helpers.def("schedule", "every_seconds", "Convenience: every(n).seconds.", [{ name: "n", type: "number", required: true }],
    function (a) { return helpers.schedule.every({ seconds: a.n, name: a.n + "s" }); });
  helpers.def("schedule", "every_minutes", "Convenience: every(n).minutes.", [{ name: "n", type: "number", required: true }],
    function (a) { return helpers.schedule.every({ seconds: a.n * 60, name: a.n + "m" }); });
  helpers.def("schedule", "every_hours", "Convenience: every(n).hours.", [{ name: "n", type: "number", required: true }],
    function (a) { return helpers.schedule.every({ seconds: a.n * 3600, name: a.n + "h" }); });
  helpers.def("schedule", "run_pending", "Run every due job and reschedule it. Returns how many ran.", [], function () {
    const now = Date.now();
    let ran = 0;
    for (const job of jobs) {
      if (job.next_due_ms <= now) {
        job.runs += 1;
        job.last_run_ms = now;
        job.next_due_ms = now + job.interval_s * 1000;
        ran += 1;
      }
    }
    return ran;
  });
  helpers.def("schedule", "list", "Registered jobs with interval, run count and next due time.", [], function () {
    return jobs.map(function (j) { return { id: j.id, name: j.name, interval_s: j.interval_s, runs: j.runs, next_due_ms: j.next_due_ms }; });
  });
  helpers.def("schedule", "cancel", "Remove one job by id. Returns true when it existed.",
    [{ name: "id", required: true }],
    function (a) {
      const id = String(helpers.unwrap(a.id, "id"));
      const idx = jobs.findIndex(function (j) { return j.id === id; });
      if (idx < 0) return false;
      jobs.splice(idx, 1);
      return true;
    });
  helpers.def("schedule", "clear", "Remove every registered job.", [], function () { const n = jobs.length; jobs.length = 0; return n; });
})();

// helpers/jobs.js — async job lane facade (RF-3292..RF-3296, PLAN_ASYNC_MODE §5).
// Reads go straight to the durable ledger (meta.json / out.log are written by the
// host via temp file + rename, so a read never sees a torn record). Mutations are
// REQUESTS the host drains after the turn: the host's JobManager stays the only
// writer of meta.json. `ack` is a sentinel file, so it needs no host round trip.
(function () {
  const helpers = globalThis.helpers;
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");
  const ID = /^J[0-9]+$/;

  function dir() {
    return process.env.POLYREPL_JOBS_DIR || path.join(process.cwd(), ".agent", "jobs");
  }

  function checkId(id) {
    if (typeof id !== "string" || !ID.test(id)) throw new Error("jobs: invalid job id " + JSON.stringify(id));
    return id;
  }

  function readRecord(id) {
    const base = path.join(dir(), checkId(id));
    let record;
    try {
      record = JSON.parse(fs.readFileSync(path.join(base, "meta.json"), "utf8"));
    } catch (e) {
      throw new Error("jobs: unknown job " + id);
    }
    if (!record.acked && fs.existsSync(path.join(base, "acked"))) record.acked = true;
    return record;
  }

  function request(payload) {
    const reqDir = path.join(dir(), "requests");
    fs.mkdirSync(reqDir, { recursive: true });
    const name = Date.now() + "-" + process.pid + "-" + Math.random().toString(16).slice(2, 10) + ".json";
    const tmp = path.join(reqDir, "." + name + ".tmp");
    fs.writeFileSync(tmp, JSON.stringify(payload) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, path.join(reqDir, name));
    return name;
  }
  helpers.__jobsRequest = request;

  helpers.def("jobs", "list", "All job records in the ledger, oldest first.", [], function () {
    let ids;
    try { ids = fs.readdirSync(dir()).filter((n) => ID.test(n)); } catch (e) { return []; }
    const out = [];
    for (const id of ids) {
      try { out.push(readRecord(id)); } catch (e) { /* record still being created */ }
    }
    return out.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  });

  helpers.def("jobs", "output", "{ record, output } of a job; output is its out.log so far.",
    [{ name: "id", type: "string", required: true }],
    function (a) {
      const record = readRecord(a.id);
      let output = "";
      try { output = fs.readFileSync(path.join(dir(), a.id, "out.log"), "utf8"); } catch (e) { /* no output yet */ }
      return { record: record, output: output };
    });

  helpers.def("jobs", "wait", "Promise of the job's record once it is no longer running (rejects after timeout_ms).",
    [{ name: "id", type: "string", required: true }, { name: "timeout_ms", type: "number", required: false }],
    function (a) {
      const limit = Number.isFinite(a.timeout_ms) ? a.timeout_ms : 60000;
      const deadline = Date.now() + limit;
      return new Promise(function (resolve, reject) {
        (function poll() {
          let record;
          try { record = readRecord(a.id); } catch (e) { reject(e); return; }
          if (record.status !== "running") { resolve(record); return; }
          if (Date.now() >= deadline) { reject(new Error("jobs.wait: " + a.id + " still running after " + limit + " ms")); return; }
          setTimeout(poll, 100);
        })();
      });
    });

  helpers.def("jobs", "ack", "Mark a finished job as consumed so [QUEUE] stops listing it (idempotent).",
    [{ name: "id", type: "string", required: true }],
    function (a) {
      const record = readRecord(a.id);
      if (record.status === "running") throw new Error("jobs.ack: " + a.id + " is still running");
      fs.writeFileSync(path.join(dir(), a.id, "acked"), "", { mode: 0o600 });
      record.acked = true;
      return record;
    });

  helpers.def("jobs", "kill", "Ask the host to kill a running job (applied when this turn ends).",
    [{ name: "id", type: "string", required: true }],
    function (a) {
      readRecord(a.id);
      request({ op: "kill", id: a.id });
      return true;
    });
})();

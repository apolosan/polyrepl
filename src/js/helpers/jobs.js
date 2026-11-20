(function () {
  const helpers = globalThis.helpers;

  /** Read the ledger dir from the project root (injected at session start). */
  function ledgerDir() {
    return helpers.__ledgerDir || ".agent/jobs";
  }

  function metaPath(id) {
    return `${ledgerDir()}/${id}/meta.json`;
  }

  function logPath(id) {
    return `${ledgerDir()}/${id}/out.log`;
  }

  async function readJSON(path) {
    try {
      const res = await fetch(path);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function writeJSON(path, data) {
    try {
      await fetch(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      return true;
    } catch {
      return false;
    }
  }

  helpers.def("jobs", "read", "Read a job's meta.json.",
    [{ name: "id", type: "string", required: true }],
    async function (a) {
      return await readJSON(metaPath(a.id));
    });

  helpers.def("jobs", "list", "List running jobs.",
    [],
    async function () {
      const dir = ledgerDir();
      try {
        const res = await fetch(dir);
        if (!res.ok) return [];
        const listing = await res.json();
        const out = [];
        for (const entry of listing) {
          if (entry.name.endsWith("/meta.json")) {
            const meta = await readJSON(`${dir}/${entry.name}`);
            if (meta) out.push(meta);
          }
        }
        return out;
      } catch {
        return [];
      }
    });

  helpers.def("jobs", "ack", "Mark a completed job as acked (idempotent).",
    [{ name: "id", type: "string", required: true }],
    async function (a) {
      const path = metaPath(a.id);
      const meta = await readJSON(path);
      if (!meta) throw new Error("not found");
      if (meta.acked) return meta;
      meta.acked = true;
      meta.seq = (meta.seq || 0) + 1;
      await writeJSON(path, meta);
      return meta;
    });

  helpers.def("jobs", "output", "Return { record, output } with accumulated out.log.",
    [{ name: "id", type: "string", required: true }],
    async function (a) {
      const path = metaPath(a.id);
      const meta = await readJSON(path);
      if (!meta) throw new Error("not found");
      let output = "";
      try {
        const res = await fetch(logPath(a.id));
        if (res.ok) output = await res.text();
      } catch { /* ignore */ }
      return { record: meta, output };
    });

  helpers.def("jobs", "wait", "Wait until the job reaches a terminal state (returns the final record).",
    [{ name: "id", type: "string", required: true }],
    async function (a) {
      const path = metaPath(a.id);
      while (true) {
        const meta = await readJSON(path);
        if (!meta) throw new Error("not found");
        if (meta.status !== "running") return meta;
        await new Promise((r) => setTimeout(r, 200));
      }
    });

  helpers.def("jobs", "kill", "Kill a job with an optional reason.",
    [{ name: "id", type: "string", required: true }, { name: "reason", type: "string", required: false }],
    async function (a) {
      const path = metaPath(a.id);
      const meta = await readJSON(path);
      if (!meta) throw new Error("not found");
      meta.status = "killed";
      meta.reason = a.reason || "shutdown";
      meta.seq = (meta.seq || 0) + 1;
      meta.finishedAt = new Date().toISOString();
      meta.mergeState = "discarded";
      await writeJSON(path, meta);
      return meta;
    });
})();
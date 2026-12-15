// helpers/test.js — test.run (RF-3291/RF-3292): tests ALWAYS run in the async test lane.
// The host drains the request after the turn, admits it as the queue's single test job
// and reports it in [QUEUE]; read the result with helpers.jobs.output(id).
(function () {
  const helpers = globalThis.helpers;

  helpers.def("test", "run", "Queue a test command in the async test lane; the job id appears in [QUEUE].",
    [{ name: "command", type: "string", required: true }, { name: "revision", type: "string", required: false }],
    function (a) {
      if (typeof a.command !== "string" || a.command.trim() === "") throw new Error("test.run: command must be a non-empty string");
      const revision = typeof a.revision === "string" ? a.revision : null;
      helpers.__jobsRequest({ op: "test", command: a.command, revision: revision });
      return { queued: true, command: a.command, revision: revision };
    });
})();

(function () {
  const helpers = globalThis.helpers;

  /** Run a test command asynchronously via the test lane.
   * Returns a Promise that resolves to the admission summary:
   * { jobId, command, accepted, deduped, evicted }. */
  async function testRun(command, revision) {
    // Emit the special marker that the turn pipeline recognizes.
    const marker = `POLYREPL_TEST_RUN:${JSON.stringify(command)}`;
    const revMarker = revision ? `POLYREPL_TEST_REV:${JSON.stringify(revision)}` : "";
    return { marker, revMarker, command, revision };
  }

  helpers.def("test", "run", "Run a test command in the async test lane.",
    [
      { name: "command", type: "string", required: true },
      { name: "revision", type: "string", required: false },
    ],
    async function (a) {
      return await testRun(a.command, a.revision);
    });
})();
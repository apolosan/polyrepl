(function () {
  const helpers = globalThis.helpers;

  function _state() {
    if (!globalThis.AGENT_STATE) globalThis.AGENT_STATE = {};
    return globalThis.AGENT_STATE;
  }

  helpers.def("state", "get", "Read a key from AGENT_STATE (null when missing).",
    [{ name: "key", type: "string", required: true }],
    function (a) {
      const v = _state()[a.key];
      return v === undefined ? null : v;
    });

  helpers.def("state", "set", "Write a key into AGENT_STATE. Returns true.",
    [{ name: "key", type: "string", required: true }, { name: "value", type: "object", required: true }],
    function (a) {
      _state()[a.key] = a.value;
      return true;
    });

  helpers.def("state", "keys", "Sorted array of keys currently in AGENT_STATE.",
    [], function () { return Object.keys(_state()).sort(); });

  helpers.def("state", "values", "Array of values currently in AGENT_STATE.",
    [], function () { return Object.values(_state()); });

  helpers.def("state", "delete", "Delete a key from AGENT_STATE. Returns true if key existed.",
    [{ name: "key", type: "string", required: true }],
    function (a) {
      const had = a.key in _state();
      delete _state()[a.key];
      return had;
    });
})();

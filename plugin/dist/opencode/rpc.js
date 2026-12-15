// The polyrepl plugin's RPC contract (OpenCode `./rpc` part): the TUI part calls it, the server part
// implements it over the shim. A plain definition object: `Rpc.define` only rejects reserved `rpc.*`
// error names and returns its argument (measured on @opencode/plugin 2.4.2).
export const PolyreplRpc = {
    id: "polyrepl",
    methods: {
        /** The `/polyrepl` panel model; with `rowId`, applies that row first (`delta` -1, 0 or 1). */
        panel: {
            input: {
                type: "object",
                properties: { rowId: { type: "string", maxLength: 80 }, delta: { type: "integer", enum: [-1, 0, 1] } },
                additionalProperties: false,
            },
            output: {
                type: "object",
                properties: { model: { type: "object" } },
                required: ["model"],
            },
        },
    },
    events: {},
};

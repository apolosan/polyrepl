export declare const PolyreplRpc: {
    readonly id: "polyrepl";
    readonly methods: {
        /** The `/polyrepl` panel model; with `rowId`, applies that row first (`delta` -1, 0 or 1). */
        readonly panel: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly rowId: {
                        readonly type: "string";
                        readonly maxLength: 80;
                    };
                    readonly delta: {
                        readonly type: "integer";
                        readonly enum: readonly [-1, 0, 1];
                    };
                };
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly model: {
                        readonly type: "object";
                    };
                };
                readonly required: readonly ["model"];
            };
        };
    };
    readonly events: {};
};

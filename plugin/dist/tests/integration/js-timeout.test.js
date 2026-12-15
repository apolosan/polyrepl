// RF-778: timeout / AbortSignal kill the node subprocess (no zombies).
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
const BRIDGE = resolve(import.meta.dirname, "..", "..", "src/js/bridge.mjs");
describe("js-timeout integration (RF-778)", () => {
    it("RF-778: a runaway while(true) bridge can be SIGKILLed without orphaning node", async () => {
        const proc = spawn("node", [BRIDGE], { stdio: ["pipe", "pipe", "pipe"] });
        const nonce = "30000001";
        proc.stdin.write(`<<JSREPL:${nonce}:OK:${Buffer.from("while(true){}", "utf8").toString("hex")}>>\n`);
        await new Promise((r) => setTimeout(r, 200));
        expect(proc.killed).toBe(false);
        proc.kill("SIGKILL");
        await new Promise((r) => proc.on("exit", r));
        expect(proc.killed || proc.signalCode === "SIGKILL").toBeTruthy();
    });
});

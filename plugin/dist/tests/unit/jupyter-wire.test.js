// RF-80/RNF-28 (plan §4.4 option B): PYREPL bridge line protocol codec — the
// hex-framed line language between the TS host and bridge.py over stdio.
// Every protocol line is ONE physical line; payloads are hex-encoded JSON
// (injection-safe, no escaping ladder — same rationale as the Lua sentinel).
import { describe, expect, it } from "vitest";
import { buildCmdExecute, buildCmdInterrupt, buildCmdPing, buildCmdResume, buildCmdShutdown, parseBridgeLine, decodePayload, } from "../../src/repl/jupyter-wire.js";
const hex = (s) => Buffer.from(s, "utf8").toString("hex");
describe("PYREPL bridge line protocol (RF-80/RNF-28)", () => {
    it("RF-80: buildCmdExecute emits a single CMD line with a hex-JSON op/execute payload", () => {
        const line = buildCmdExecute("a1b2c3d4", "print(1 + 1)");
        expect(line.startsWith("<<PYREPL:CMD:")).toBe(true);
        expect(line.endsWith(">>")).toBe(true);
        expect(line.includes("\n")).toBe(false);
        const payload = decodePayload(line, "<<PYREPL:CMD:");
        expect(JSON.parse(payload)).toEqual({ op: "execute", nonce: "a1b2c3d4", code: "print(1 + 1)" });
    });
    it("RNF-28: nasty code (quotes, newlines, ]] and braces) round-trips through the hex frame unescaped", () => {
        const nasty = "print('\"')\nprint(']]')  # }} \\\\ end";
        const line = buildCmdExecute("deadbeef", nasty);
        const decoded = JSON.parse(decodePayload(line, "<<PYREPL:CMD:"));
        expect(decoded.code).toBe(nasty);
    });
    it("RF-80: parseBridgeLine classifies boot/msg/ret/req/ok/err/notice/pong lines", () => {
        const boot = parseBridgeLine("<<PYREPL:BOOT:" + hex(JSON.stringify({ py: "3.13.2", ipykernel: "7.3.0", jc: "8.9.1", zmq: "27.2.0", kernel: "abc", conn: "/tmp/c.json" })) + ">>");
        expect(boot.kind).toBe("boot");
        if (boot.kind === "boot") {
            expect(boot.info.py).toBe("3.13.2");
            expect(boot.info.ipykernel).toBe("7.3.0");
        }
        const msg = parseBridgeLine("<<PYREPL:a1:MSG:" + hex(JSON.stringify({ msg_type: "stream", content: { name: "stdout", text: "hi\n" } })) + ">>");
        expect(msg.kind).toBe("msg");
        if (msg.kind === "msg") {
            expect(msg.nonce).toBe("a1");
            expect(msg.message.msg_type).toBe("stream");
        }
        const ret = parseBridgeLine("<<PYREPL:b2:RET:" + hex("42") + ">>");
        expect(ret.kind).toBe("ret");
        if (ret.kind === "ret")
            expect(ret.text).toBe("42");
        const req = parseBridgeLine("<<PYREPL:c3:REQ:" + hex("llm_query\u0001who are you") + ">>");
        expect(req.kind).toBe("req");
        if (req.kind === "req")
            expect(req.payload).toBe("llm_query\u0001who are you");
        const ok = parseBridgeLine("<<PYREPL:d4:OK>>");
        expect(ok.kind).toBe("ok");
        if (ok.kind === "ok")
            expect(ok.nonce).toBe("d4");
        const err = parseBridgeLine("<<PYREPL:e5:ERR:" + hex("kernel died") + ">>");
        expect(err.kind).toBe("err");
        if (err.kind === "err")
            expect(err.error).toBe("kernel died");
        const notice = parseBridgeLine("<<PYREPL:NOTICE:" + hex("kernel restarted") + ">>");
        expect(notice.kind).toBe("notice");
        const pong = parseBridgeLine("<<PYREPL:PONG>>");
        expect(pong.kind).toBe("pong");
    });
    it("RNF-28: malformed or foreign lines degrade to {kind:'other'} — never throw", () => {
        expect(parseBridgeLine("garbage line").kind).toBe("other");
        expect(parseBridgeLine("<<LUAREPL:abc:OK>>").kind).toBe("other");
        expect(parseBridgeLine("<<PYREPL:a1:MSG:zzzz>>").kind).toBe("other");
    });
    it("RF-80: control commands emit compact single-line frames", () => {
        expect(buildCmdInterrupt()).toBe("<<PYREPL:CMD:" + Buffer.from(JSON.stringify({ op: "interrupt" })).toString("hex") + ">>");
        expect(JSON.parse(decodePayload(buildCmdShutdown(), "<<PYREPL:CMD:")).op).toBe("shutdown");
        expect(JSON.parse(decodePayload(buildCmdPing(), "<<PYREPL:CMD:")).op).toBe("ping");
        const resume = buildCmdResume("nonce99", "the answer");
        expect(parseBridgeLine(resume).kind).toBe("other"); // CMD lines are host->bridge, not parsed here
        const decoded = JSON.parse(decodePayload(resume, "<<PYREPL:CMD:"));
        expect(decoded).toEqual({ op: "resume", nonce: "nonce99", value: "the answer" });
    });
});

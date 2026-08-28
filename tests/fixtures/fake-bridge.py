#!/usr/bin/env python3
"""Hermetic test double for the pyrepl bridge (plan 8: fake bridge).

Implements the PYREPL stdio protocol WITHOUT ZeroMQ: executes python code in
its own process, captures stdout/stderr, routes marker lines to protocol
frames, emulates ipykernel message shapes (stream/execute_result/error), and
emits BOOT at start. Used by unit/session-level tests; the REAL kernel appears
only in tests/integration/pyrepl.test.ts.
"""

import argparse
import binascii
import contextlib
import io
import json
import sys
import traceback

GLOBALS = {}


def hx(data):
    if isinstance(data, str):
        data = data.encode("utf-8")
    return binascii.hexlify(data).decode("ascii")


def emit(line):
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def route_lines(nonce, captured):
    """Split captured text into marker frames; return the remaining text."""
    kept = []
    for line in captured.splitlines(keepends=True):
        line_no_nl = line.rstrip("\n")
        if line_no_nl.startswith("<<PYREPL_RET>>"):
            rest = line_no_nl[len("<<PYREPL_RET>>"):]
            if rest and all(c in "0123456789abcdef" for c in rest):
                emit("<<PYREPL:%s:RET:%s>>" % (nonce, rest))
                continue
        if line_no_nl.startswith("<<PYREPL:"):
            body = line_no_nl[len("<<PYREPL:"):]
            if body.endswith(">>"):
                head = body[:-2]
                parts = head.split(":")
                if len(parts) == 2 and parts[1] == "OK":
                    emit("<<PYREPL:%s:OK>>" % nonce)
                    continue
                if len(parts) == 3 and parts[1] == "ERR" and all(c in "0123456789abcdef" for c in parts[2]):
                    emit("<<PYREPL:%s:ERR:%s>>" % (nonce, parts[2]))
                    continue
                if len(parts) == 3 and parts[1] == "REQ" and all(c in "0123456789abcdef" for c in parts[2]):
                    emit("<<PYREPL:%s:REQ:%s>>" % (nonce, parts[2]))
                    continue
        kept.append(line)
    return "".join(kept)


def run_execute(nonce, code):
    out = io.StringIO()
    err = io.StringIO()
    error_msg = None
    result_text = None
    try:
        # displayhook parity: bare expressions produce execute_result
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                value = eval(code, GLOBALS, GLOBALS)
            if value is not None:
                result_text = repr(value)
        except SyntaxError:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                exec(code, GLOBALS, GLOBALS)
    except Exception:
        error_msg = traceback.format_exc()
    if out.getvalue():
        rest = route_lines(nonce, out.getvalue())
        if rest:
            emit("<<PYREPL:%s:MSG:%s>>" % (nonce, hx(json.dumps({"msg_type": "stream", "content": {"name": "stdout", "text": rest}}))))
    if err.getvalue():
        rest = route_lines(nonce, err.getvalue())
        if rest:
            emit("<<PYREPL:%s:MSG:%s>>" % (nonce, hx(json.dumps({"msg_type": "stream", "content": {"name": "stderr", "text": rest}}))))
    if result_text is not None:
        emit("<<PYREPL:%s:MSG:%s>>" % (nonce, hx(json.dumps({"msg_type": "execute_result", "content": {"execution_count": 1, "data": {"text/plain": result_text}, "metadata": {}}}))))
    if error_msg:
        lines = error_msg.rstrip("\n").split("\n")
        ename = "RuntimeError"
        if lines:
            last = lines[-1]
            if ":" in last:
                ename = last.split(":", 1)[0].strip()
        trace = lines[-6:] if len(lines) > 1 else lines
        emit("<<PYREPL:%s:MSG:%s>>" % (nonce, hx(json.dumps({"msg_type": "error", "content": {"ename": ename, "evalue": error_msg.strip().split(chr(10))[-1], "traceback": ["Traceback (most recent call last):"] + trace}}))))
    emit("<<PYREPL:%s:OK>>" % nonce)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--project-root", required=True)
    args = ap.parse_args()
    GLOBALS["__name__"] = "__main__"
    GLOBALS["__project_root__"] = args.project_root
    boot = {"py": "%d.%d.%d" % sys.version_info[:3], "ipykernel": "0.0.0", "jc": "0.0.0", "zmq": "0.0.0", "kernel": "fake", "conn": ""}
    emit("<<PYREPL:BOOT:" + hx(json.dumps(boot)) + ">>")
    for line in sys.stdin:
        line = line.strip()
        if not line.startswith("<<PYREPL:CMD:"):
            continue
        try:
            payload = json.loads(binascii.unhexlify(line[len("<<PYREPL:CMD:"):-2]).decode("utf-8"))
        except Exception:
            continue
        op = payload.get("op")
        if op == "ping":
            emit("<<PYREPL:PONG>>")
        elif op == "shutdown":
            emit("<<PYREPL:NOTICE:" + hx("fake bridge shutdown complete") + ">>")
            return
        elif op == "execute":
            run_execute(payload.get("nonce", ""), payload.get("code", ""))
        elif op == "resume":
            pass  # M3e thread-mode upgrade lands with the RLM milestone
        elif op == "interrupt":
            pass


if __name__ == "__main__":
    main()

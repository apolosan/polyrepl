#!/usr/bin/env python3
"""pyrepl bridge (M3c, RF-79..RF-92 + RF-86 fix + L() debug logging)."""
import argparse, binascii, json, os, queue, signal, sys, threading, time
from jupyter_client import KernelManager

T0 = time.time()
DEBUG_LOG = os.environ.get(
    "POLYREPL_BRIDGE_LOG",
    os.path.join(os.environ.get("TMPDIR", "/tmp"), f"bridge-{os.getpid()}.log"),
)  # P-02: per-process path prevents multi-tenant clobbering of /tmp/bridge-trace.log
def L(msg):
    line = "[BRIDGE+%6.2f] %s\n" % (time.time() - T0, msg)
    sys.stderr.write(line)
    sys.stderr.flush()
    try:
        with open(DEBUG_LOG, "a") as _f:
            _f.write(line)
    except Exception:
        pass

def hx(data):
    if isinstance(data, str): data = data.encode("utf-8")
    return binascii.hexlify(data).decode("ascii")
def emit(line):
    L("emit: " + line[:80])
    sys.stdout.write(line + "\n"); sys.stdout.flush()

def marker_of(text):
    if text.startswith("<<PYREPL_RET>>"):
        rest = text[len("<<PYREPL_RET>>"):]
        if rest and all(c in "0123456789abcdef" for c in rest):
            return ("RET", rest, "")
    if text.startswith("<<PYREPL:"):
        body = text[len("<<PYREPL:"):]
        if body.endswith(">>"):
            head = body[:-2]; parts = head.split(":")
            if len(parts) == 2 and parts[1] == "OK":
                return ("OK", "", "")
            if len(parts) == 3 and parts[1] == "ERR" and all(c in "0123456789abcdef" for c in parts[2]):
                return ("ERR", "", parts[2])
            if len(parts) == 3 and parts[1] == "REQ" and all(c in "0123456789abcdef" for c in parts[2]):
                return ("REQ", "", parts[2])
    return None

class KernelDied(Exception):
    pass

class Bridge:
    def __init__(self, project_root, kernel_dir):
        self.project_root = project_root
        self.kernel_dir = kernel_dir
        self.conn_path = os.path.join(kernel_dir, "kernel.json")
        self.cmd_queue = queue.Queue()
        self.km = None; self.client = None
        self.reply_sock = None; self.reply_port = None
        self.current_nonce = ""
        self._read_thread = None

    def spawn_kernel(self):
        L("spawn_kernel BEGIN")
        os.makedirs(self.kernel_dir, exist_ok=True)
        env = dict(os.environ)
        env.pop("PYTHONPATH", None); env.pop("PYTHONHOME", None); env.pop("PYTHONSTARTUP", None)
        env["PYTHONNOUSERSITE"] = "1"
        if self.reply_port: env["PYREPL_REPLY_PORT"] = str(self.reply_port)
        self.km = KernelManager(
            kernel_name="python3",
            connection_file=self.conn_path,
            kernel_cmd=[sys.executable, "-m", "ipykernel_launcher", "--parent", str(os.getpid()), "-f", "{connection_file}"],
        )
        self.km.start_kernel(cwd=self.project_root, env=env)
        os.chmod(self.conn_path, 0o600)
        self.client = self.km.client()
        self.client.start_channels()
        self.client.wait_for_ready(timeout=120)
        L("spawn_kernel DONE")

    def teardown_kernel(self):
        L("teardown_kernel")
        try:
            if self.client: self.client.stop_channels()
        except Exception: pass
        try:
            if self.km: self.km.shutdown_kernel(now=True)
        except Exception: pass

    def restart_kernel(self):
        L("restart_kernel BEGIN")
        emit("<<PYREPL:NOTICE:" + hx("kernel died \xe2\x80\x94 restarting") + ">>")
        try:
            if self.client: self.client.stop_channels()
        except Exception: pass
        try:
            self.km.restart_kernel(now=True)
        except Exception:
            try: self.km.start_kernel(cwd=self.project_root)
            except Exception:
                emit("<<PYREPL:NOTICE:" + hx("kernel restart FAILED") + ">>")
                return False
        self.client = self.km.client()
        self.client.start_channels()
        try: self.client.wait_for_ready(timeout=120)
        except Exception:
            emit("<<PYREPL:NOTICE:" + hx("kernel restart FAILED") + ">>")
            return False
        emit("<<PYREPL:NOTICE:" + hx("kernel restarted") + ">>")
        L("restart_kernel DONE")
        return True

    def start_reader(self):
        def _read():
            for line in sys.stdin:
                L("stdin line received (" + str(len(line)) + " bytes): " + repr(line)[:120])
                self.cmd_queue.put(line)
        self._read_thread = threading.Thread(target=_read, daemon=True); self._read_thread.start()

    def next_cmd(self, timeout=0.2):
        try: return self.cmd_queue.get(timeout=timeout)
        except queue.Empty: return None

    def open_reply_channel(self):
        import zmq
        ctx = zmq.Context.instance()
        self.reply_sock = ctx.socket(zmq.PAIR)
        self.reply_sock.bind("tcp://127.0.0.1:0")
        endpoint = self.reply_sock.getsockopt_string(zmq.LAST_ENDPOINT)
        self.reply_port = int(endpoint.rsplit(":", 1)[1])

    def route_message(self, msg, nonce, state):
        # RF-NMCP-005: a mid-turn host call switches the active nonce to the
        # resume command's nonce; every frame emitted from then on (REQ/MSG/OK)
        # must carry it, or the host waiting on the resume never matches.
        nonce = self.current_nonce
        msg_type = msg.get("msg_type", "")
        content = msg.get("content", {})
        if msg_type == "stream":
            text = content.get("text", "")
            L("route_message stream: bytes=" + str(len(text)) + " text_preview=" + text[:80].replace("\n","\\n"))
            kept_lines = []
            frames = []
            for line in text.splitlines(keepends=True):
                line_no_nl = line.rstrip("\n")
                marker = marker_of(line_no_nl)
                if marker:
                    kind, payload, hexpayload = marker
                    if kind == "RET": frames.append("<<PYREPL:%s:RET:%s>>" % (nonce, payload))
                    elif kind == "REQ": frames.append("<<PYREPL:%s:REQ:%s>>" % (nonce, hexpayload))
                    elif kind == "OK":
                        frames.append("<<PYREPL:%s:OK>>" % nonce); state["saw_terminal"] = True
                    elif kind == "ERR":
                        frames.append("<<PYREPL:%s:ERR:%s>>" % (nonce, payload)); state["saw_terminal"] = True
                else: kept_lines.append(line)
            # RF-NMCP-005: user output FIRST, protocol frames after. Emitting the
            # REQ before the MSG made the host resolve the stage without the
            # output that was produced just before the host call.
            if kept_lines:
                kept = "".join(kept_lines)
                emit("<<PYREPL:%s:MSG:%s>>" % (nonce, hx(json.dumps({"msg_type": "stream", "content": {"name": content.get("name"), "text": kept}}))))
            for frame in frames:
                emit(frame)
            return
        if msg_type in ("execute_result", "display_data", "error"):
            L("route_message " + msg_type)
            slim = {"msg_type": msg_type, "content": content}
            emit("<<PYREPL:%s:MSG:%s>>" % (nonce, hx(json.dumps(slim))))
            return
        L("route_message UNHANDLED msg_type=" + msg_type)

    def run_turn(self, nonce, code):
        self.current_nonce = nonce
        L("run_turn BEGIN nonce=" + nonce + " code_len=" + str(len(code)))
        state = {"saw_terminal": False}
        msg_id = self.client.execute(code)
        L("run_turn msg_id=" + msg_id)
        last_progress = time.time()
        iopub_count = 0
        while True:
            cmd = self.next_cmd(timeout=0)
            if cmd is not None: self.dispatch_async(cmd, nonce)
            try: msg = self.client.get_iopub_msg(timeout=0.5)
            except Exception:
                if not self.km.is_alive():
                    L("run_turn kernel died"); raise KernelDied("kernel process exited")
                if time.time() - last_progress > 240:
                    L("run_turn iopub stall >240s"); raise KernelDied("iopub stall (>240s without messages)")
                continue
            iopub_count += 1
            last_progress = time.time()
            ph = msg.get("parent_header", {}).get("msg_id", "?")
            mt = msg.get("msg_type", "?")
            es = msg.get("content", {}).get("execution_state", "")
            if ph != msg_id:
                L("iopub[%d] OTHER parent=%s type=%s" % (iopub_count, ph, mt))
                continue
            L("iopub[%d] MATCHED type=%s es=%s" % (iopub_count, mt, es))
            self.route_message(msg, nonce, state)
            if msg.get("msg_type") == "status" and msg.get("content", {}).get("execution_state") == "idle":
                L("run_turn status:idle saw_terminal=" + str(state["saw_terminal"]))
                if not state["saw_terminal"]: emit("<<PYREPL:%s:OK>>" % self.current_nonce)
                return True

    def dispatch_async(self, line, current_nonce=None):
        line = line.strip()
        if not line.startswith("<<PYREPL:CMD:"): return
        try: payload = json.loads(binascii.unhexlify(line[len("<<PYREPL:CMD:"):-2]).decode("utf-8"))
        except Exception: return
        op = payload.get("op")
        if op == "interrupt":
            try: self.km.interrupt_kernel(); emit("<<PYREPL:NOTICE:" + hx("interrupt requested") + ">>")
            except Exception: pass
        elif op == "ping": emit("<<PYREPL:PONG>>")
        elif op == "kill_kernel":
            try: self.km.kill_kernel()
            except Exception: pass
            emit("<<PYREPL:NOTICE:" + hx("kernel killed for test") + ">>")
            # RF-86 fix: restart immediately
            try:
                self.restart_kernel()
            except Exception:
                emit("<<PYREPL:NOTICE:" + hx("kernel restart FAILED") + ">>")
        elif op == "resume" and self.reply_sock is not None:
            # RF-NMCP-005: adopt the resume nonce BEFORE answering so the next
            # REQ/OK frame is emitted under the nonce the host is waiting on.
            self.current_nonce = payload.get("nonce", self.current_nonce) or self.current_nonce
            value = payload.get("value", "")
            try: self.reply_sock.send(value.encode("utf-8"))
            except Exception: pass

    def run(self):
        L("run BEGIN")
        self.start_reader()
        while True:
            line = self.next_cmd(timeout=10)
            if line is None:
                if self.km and not self.km.is_alive():
                    emit("<<PYREPL:NOTICE:" + hx("kernel died while idle \xe2\x80\x94 restarting") + ">>")
                    if not self.restart_kernel(): self.teardown_kernel(); return
                continue
            line = line.strip()
            if not line.startswith("<<PYREPL:CMD:"): continue
            try: payload = json.loads(binascii.unhexlify(line[len("<<PYREPL:CMD:"):-2]).decode("utf-8"))
            except Exception: continue
            op = payload.get("op")
            L("cmd: " + str(op))
            if op == "ping": emit("<<PYREPL:PONG>>")
            elif op == "shutdown":
                self.teardown_kernel(); emit("<<PYREPL:NOTICE:" + hx("bridge shutdown complete") + ">>"); return
            elif op in ("interrupt", "kill_kernel", "resume"): self.dispatch_async(line)
            elif op == "execute":
                nonce = payload.get("nonce", "")
                code = payload.get("code", "")
                try: self.run_turn(nonce, code)
                except KernelDied as exc:
                    emit("<<PYREPL:%s:ERR:%s>>" % (nonce, hx(str(exc))))
                    self.restart_kernel()
                except Exception as exc:
                    emit("<<PYREPL:%s:ERR:%s>>" % (nonce, hx("bridge turn failure: " + str(exc))))
            else: emit("<<PYREPL:NOTICE:" + hx("unknown op: " + str(op)) + ">>")

def main():
    ap = argparse.ArgumentParser(description="pyrepl bridge (M3c, debug)")
    ap.add_argument("--project-root", required=True)
    ap.add_argument("--kernel-dir", required=True)
    args = ap.parse_args()
    L("main BEGIN project_root=" + args.project_root + " kernel_dir=" + args.kernel_dir)
    def _sigterm(_sig, _frame): raise SystemExit(0)
    signal.signal(signal.SIGTERM, _sigterm)
    bridge = Bridge(args.project_root, args.kernel_dir)
    bridge.open_reply_channel()
    try: bridge.spawn_kernel()
    except Exception as exc:
        import traceback
        sys.stderr.write("bridge boot failure: " + str(exc) + "\n"); traceback.print_exc(); sys.stderr.flush()
        emit("<<PYREPL:NOTICE:" + hx("bridge boot failure: " + str(exc)) + ">>")
        bridge.teardown_kernel(); sys.exit(1)
    import ipykernel, jupyter_client, zmq
    boot = {"py": sys.version.split()[0], "ipykernel": ipykernel.__version__, "jc": jupyter_client.__version__, "zmq": zmq.__version__, "kernel": str(getattr(bridge.km, "kernel_id", "") or ""), "conn": bridge.conn_path}
    emit("<<PYREPL:BOOT:" + hx(json.dumps(boot)) + ">>")
    try: bridge.run()
    finally: bridge.teardown_kernel()

if __name__ == "__main__": main()


# RF-309: Branch by Abstraction -- run_turn_v2 is the SYNC, lock-protected
# wrapper around StrategyRegistry.execute (audit patch P-02 sub-steps 9.1/9.2).
# The legacy `run_turn` remains the default; the `__polyrepl_intelligence_v1__`
# flag decides which one `Bridge.run()` calls.
import threading
_turn_lock = threading.Lock()

def run_turn_v2(code, nonce, *, strategy=None, advice=None):
    """SYNC, lock-protected turn entry point (per audit F-B01 + F-D01).

    The lock prevents concurrent sub-agent turns (RF-163 shared AGENT_STATE)
    from interleaving. Strategy defaults to legacy (passthrough); advice is
    optional (advisor output for telemetry).
    """
    from strategy import StrategyRegistry, _DefaultStrategy
    # Lazy-init registry; bridge is a singleton in the kernel process.
    global _registry
    try:
        reg = _registry
    except NameError:
        reg = _registry = StrategyRegistry(bridge=BridgeRef())
    with _turn_lock:
        intent = classify(code) if not advice else advice.get("intent")
        s = strategy or _DefaultStrategy()
        out = s.execute_sync(BridgeRef(), code, nonce)
        return out.output


class BridgeRef:
    """Minimal bridge handle for StrategyRegistry; delegates to module-level helpers."""
    def run_turn(self, code, nonce):
        # Fallback to the legacy dispatch path; the real bridge inherits
        # jupyter_client threading and the marker protocol. For V1 we
        # simply call run_turn.
        return run_turn(code, nonce)


# RF-307 + audit patch P-04 sub-step 11.1: bounded side-channel queue for
# streaming chunks (drop-oldest policy).
import queue as _queue
_stream_queue = _queue.Queue(maxsize=1024)
_stream_drops_total = 0

def push_stream_chunk(chunk):
    """Push a streaming chunk to the side channel. Drops oldest if full."""
    global _stream_drops_total
    try:
        _stream_queue.put_nowait(chunk)
    except _queue.Full:
        try:
            _stream_queue.get_nowait()  # drop oldest
            _stream_queue.put_nowait(chunk)
            _stream_drops_total += 1
        except Exception:
            pass

def drain_stream_queue(timeout=0.1):
    """Drain the side channel queue (used by AbortSignal handler, F-D03)."""
    chunks = []
    try:
        while True:
            chunks.append(_stream_queue.get_nowait())
    except _queue.Empty:
        pass
    return chunks

def get_stream_drop_count():
    return _stream_drops_total

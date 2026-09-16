# RF-670..RF-674 (S1): the MCP call chain MUST be bounded end to end.
#
# Measured facts: mcp.py already defines _DEFAULT_TIMEOUT_S = 15.0 and the stdio handshake loops
# while remaining > 0; the configured `design-patterns` server is stdio; yet a live call stalled the
# kernel for >240 s. The unbounded part is therefore NOT the request read -- it is the
# cleanup/termination path (a wait without a deadline). These tests pin a hard ceiling on the whole
# call and on terminating a child that ignores SIGTERM.
import json, os, subprocess, sys, tempfile, shutil, time, unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', 'src', 'python'))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from helpers import mcp as M  # noqa: E402

STUB = "import json, signal, sys, time\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)  # a server that refuses polite termination\nmode = sys.argv[1] if len(sys.argv) > 1 else 'after-init'\ndef emit(obj):\n    sys.stdout.write(json.dumps(obj) + '\\n'); sys.stdout.flush()\nfor line in sys.stdin:\n    line = line.strip()\n    if not line:\n        continue\n    try:\n        msg = json.loads(line)\n    except Exception:\n        continue\n    method = str(msg.get('method') or '')\n    if method == 'initialize':\n        if mode != 'silent':\n            emit({'jsonrpc': '2.0', 'id': msg.get('id'), 'result': {\n                'protocolVersion': '2025-06-18', 'serverInfo': {'name': 'stub', 'version': '0'}}})\n        continue\n    if method.startswith('notifications/'):\n        continue\n    time.sleep(600)   # never answer the real request"


class TestMcpTimeout(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix='mcp-hang-')
        os.makedirs(os.path.join(self.root, '.pi'), exist_ok=True)
        self.stub = os.path.join(self.root, 'stub_server.py')
        with open(self.stub, 'w', encoding='utf-8') as fh:
            fh.write(STUB)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _configure(self, mode, name='stub'):
        cfg = {'mcpServers': {name: {'command': sys.executable, 'args': [self.stub, mode]}}}
        with open(os.path.join(self.root, '.pi', 'mcp.json'), 'w', encoding='utf-8') as fh:
            json.dump(cfg, fh)

    # RF-670: handshake + request + cleanup are all bounded by the documented budget.
    def test_RF_670_call_is_bounded_when_the_server_answers_then_hangs(self):
        self._configure('after-init')
        started = time.monotonic()
        result = M.call('stub', 'tools/list', {}, self.root)
        elapsed = time.monotonic() - started
        self.assertIn('error', result, result)
        self.assertLess(elapsed, 45.0, 'call took %.1fs (budget must bound cleanup too)' % elapsed)

    # RF-671: the budget is configurable; a shorter budget must be honoured.
    def test_RF_671_budget_is_overridable(self):
        self._configure('after-init')
        os.environ['POLYREPL_MCP_TIMEOUT'] = '3'
        try:
            started = time.monotonic()
            result = M.call('stub', 'tools/list', {}, self.root)
            elapsed = time.monotonic() - started
        finally:
            os.environ.pop('POLYREPL_MCP_TIMEOUT', None)
        self.assertIn('error', result, result)
        self.assertLess(elapsed, 25.0, 'override ignored: %.1fs' % elapsed)

    # RF-672: a server that never answers at all is bounded by the handshake phase.
    def test_RF_672_silent_server_is_bounded(self):
        self._configure('silent')
        started = time.monotonic()
        result = M.call('stub', 'tools/list', {}, self.root)
        elapsed = time.monotonic() - started
        self.assertIn('error', result, result)
        self.assertLess(elapsed, 45.0, 'silent server took %.1fs' % elapsed)

    # RF-673: an unknown server name is a fast, structured error.
    def test_RF_673_unknown_server_fails_fast(self):
        started = time.monotonic()
        result = M.call('does-not-exist', 'tools/list', {}, self.root)
        elapsed = time.monotonic() - started
        self.assertIn('error', result)
        self.assertIn('unknown MCP server', result['error'])
        self.assertLess(elapsed, 2.0, 'unknown server took %.1fs' % elapsed)

    # RF-674: terminating a child that IGNORES SIGTERM must still return within the grace budget.
    def test_RF_674_terminating_a_stubborn_child_is_bounded(self):
        proc = subprocess.Popen([sys.executable, self.stub, 'silent'], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        try:
            started = time.monotonic()
            M._terminate_proc(proc)
            elapsed = time.monotonic() - started
            self.assertLess(elapsed, 10.0, 'termination took %.1fs for a SIGTERM-ignoring child' % elapsed)
            self.assertIsNotNone(proc.poll(), 'child survived termination')
        finally:
            if proc.poll() is None:
                proc.kill()


if __name__ == '__main__':
    unittest.main(verbosity=2)

"""time helper pack (RF-87/88, M3b3, plan §3.6). Lua time contract."""
import time as _t

def now() -> str:
    return _t.strftime("%Y-%m-%dT%H:%M:%SZ", _t.gmtime())

def sleep_ms(ms: int) -> None:
    if ms > 0:
        _t.sleep(ms / 1000.0)

"""libhub/__main__.py -- `python -m libhub autoinstall --install|--status`.

Synchronous CLI behind `/polyrepl libraries install`. It prints one JSON line, waits for the install to
finish (RF-901) and never tracebacks -- the command must be safe to run from the REPL and from the
first-session installer."""

from __future__ import annotations

import json
import os
import sys
from typing import List, Optional

from . import autoinstall as A

USAGE = "usage: python -m libhub autoinstall --install|--status --project-root DIR"
#: RF-1010: `/polyrepl libraries install` is the ONLY installation entry point. The command passes this
#: token to the child it spawns; any other invocation of `--install` is refused (no second install mode).
TOKEN_ENV = "PYREPL_LIBHUB_INSTALL_TOKEN"


def _flag(argv: List[str], name: str) -> Optional[str]:
    for i, token in enumerate(argv):
        if token == name and i + 1 < len(argv):
            return argv[i + 1]
        if token.startswith(name + "="):
            return token.split("=", 1)[1]
    return None


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] != "autoinstall":
        print(json.dumps({"error": USAGE}, sort_keys=True))
        return 2
    root = _flag(argv, "--project-root") or os.environ.get("PYREPL_PROJECT_ROOT") or os.getcwd()
    try:
        if "--install" in argv:
            if not os.environ.get(TOKEN_ENV):
                print(json.dumps({"action": "command_only",
                                  "error": "installation only via /polyrepl libraries install"},
                                 sort_keys=True))
                return 3
            # RF-1009: one NDJSON progress line per step, flushed, so the TUI footer can render a live bar;
            # the final line is the full summary (backward compatible with the previous contract).
            def _stream(event):
                print(json.dumps(event, sort_keys=True), flush=True)

            summary = A.install_now(root, on_event=_stream)
            print(json.dumps(dict(summary, event="done"), sort_keys=True), flush=True)
            return 0
        if "--status" in argv:
            state = A.read_state(root)
            print(json.dumps({
                "summary": A.summarize(state),
                "ready": A.is_ready(root),
                "overlay": A.read_overlay(root),
                "interpreter": state.get("interpreter", ""),
                "ts": state.get("ts", ""),
            }, sort_keys=True))
            return 0
    except Exception as exc:  # noqa: BLE001 -- a CLI used by a command may never traceback
        print(json.dumps({"error": "%s: %s" % (type(exc).__name__, exc)}, sort_keys=True))
        return 1
    print(json.dumps({"error": USAGE}, sort_keys=True))
    return 2


if __name__ == "__main__":  # pragma: no cover - exercised through a subprocess in the battery
    raise SystemExit(main())

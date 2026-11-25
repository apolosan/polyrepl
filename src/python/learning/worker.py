"""RF-LEARN-WARM-01: persistent JSON-line worker for the per-turn learner.

Before this module every polyrepl turn paid TWO cold subprocesses
(`python -m learning.recommend` for the recommendations and again with `--record-turn` for the
pair), each one behind `execFileSync` and a 25 s budget: `uv` resolved the environment from
scratch and `learning/__init__` imported eleven submodules before touching sqlite.

Protocol (one JSON document per line, both directions):
    in   {"op": "recommend"|"record-turn", "projectRoot": str, "envText": str?,
          "actionText": str?, "score": number?, "topK": int?, "turn": str?}
    out  {"ok": true, "result": {...}} | {"ok": false, "error": "Type: message"}

The worker never exits on a failed request: a bad turn degrades to one error line and the process
keeps serving (the host reuses it for the rest of the session). Errors are one line, never a
traceback on stdout, so protocol parsing at the host stays trivial.
"""
import json
import sys


def _request_to_opts(request: dict) -> dict:
    """Map the wire payload onto the CLI option dict (`recommend._cli_argv` shape)."""
    return {
        "project_root": str(request.get("projectRoot") or "."),
        "env_text": request.get("envText"),
        "action_text": request.get("actionText"),
        "score": request.get("score"),
        "top_k": request.get("topK"),
        "turn": request.get("turn"),
        "throughput": request.get("throughput"),
        "record_turn": request.get("op") == "record-turn",
    }


def handle(request: dict) -> dict:
    """One request -> one response payload. Never raises.

    The `recommend` module is imported HERE, not at module load: a host missing a learning
    dependency must get one error line per request (and keep the worker alive), not a dead
    process that the host has to respawn.
    """
    op = request.get("op")
    if op not in ("recommend", "record-turn"):
        return {"ok": False, "error": "unknown op: %s" % (op,)}
    try:
        from . import recommend as _recommend
        return {"ok": True, "result": _recommend.run_request(_request_to_opts(request))}
    except BaseException as exc:  # RNF-2006: a bad turn must not kill the warm process
        return {"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)}


def main(stream=None) -> int:
    source = stream if stream is not None else sys.stdin
    out = sys.stdout
    for line in source:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            if not isinstance(request, dict):
                raise ValueError("request must be a JSON object")
            payload = handle(request)
        except BaseException as exc:
            payload = {"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)}
        out.write(json.dumps(payload, ensure_ascii=True) + "\n")
        out.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())

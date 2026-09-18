"""tests/fixtures/typesafe-mock.py — Mock backend for api.typesafe.ai.

Mocks the /v1/systemone endpoint per the TypeSafe SDK v0.6+ wire schema.
The SDK decodes responses via msgspec tagged unions: each answer MUST include
a "type" discriminator field ("noul" | "choice" | "score" | "structure").

Modes (via TYPESAFE_MOCK_MODE env var):
  - golden  (default): fixed response per question type
  - scripted: replays a fixed sequence (TYPESAFE_MOCK_SCRIPT = JSON path)
  - chaos   : random valid response (stress test)
"""
from __future__ import annotations

import argparse
import json
import os
import random
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

PATH_SYSTEMONE = "/v1/systemone"


def _golden_response(req_body: dict) -> dict:
    """Return a fixed response matching the TypeSafe SystemOneResponse schema.

    Per msgspec tagged union: each answer MUST have a "type" field for dispatch.
    """
    answers: dict = {}
    for qid, q in req_body.get("questions", {}).items():
        qtype = q.get("type")
        if qtype == "noul":
            answers[qid] = {"type": "noul", "noul": 0.85, "confidence": 0.92}
        elif qtype == "choice":
            criteria = q.get("criteria") or {}
            first_label = next(iter(criteria), "unknown")
            n = max(len(criteria), 1)
            answers[qid] = {
                "type": "choice",
                "choice": first_label,
                "confidence": 0.7,
                "probabilities": {k: 1.0 / n for k in criteria},
            }
        elif qtype == "score":
            criteria = q.get("criteria") or []
            n = max(len(criteria), 1)
            # SDK expects legend + probabilities keyed by INTEGER score levels.
            legend_dict = {i: c for i, c in enumerate(criteria)}
            prob_dict = {i: 1.0 / n for i in range(n)}
            answers[qid] = {
                "type": "score",
                "score": (n - 1) / 2 if n > 1 else 0.0,
                "confidence": 0.8,
                "legend": legend_dict,
                "probabilities": prob_dict,
            }
        elif qtype == "structure":
            answers[qid] = {
                "type": "structure",
                "fields": {"kind": "mock", "score": 0.5},
                "confidence": 0.7,
            }
        else:
            answers[qid] = {"type": qtype, "error": f"unknown question type: {qtype}"}
    return {
        "answers": answers,
        "model": os.environ.get("TYPESAFE_MOCK_MODEL", "jev-1.13.0-mock"),
        "request_id": f"mock_{random.randint(100000, 999999)}",
        "usage": {"input_tokens": random.randint(50, 500), "output_tokens": random.randint(20, 200)},
    }


def _chaos_response(req_body: dict) -> dict:
    """Random valid response that preserves the type discriminator."""
    body = _golden_response(req_body)
    for v in body["answers"].values():
        qtype = v.get("type")
        if qtype == "noul":
            v["noul"] = round(random.random(), 3)
            v["confidence"] = round(random.uniform(0.5, 1.0), 3)
        elif qtype == "choice":
            labels = list(v.get("probabilities", {}).keys())
            if labels:
                v["choice"] = random.choice(labels)
                p = {k: round(random.random(), 3) for k in labels}
                total = sum(p.values()) or 1.0
                v["probabilities"] = {k: vv / total for k, vv in p.items()}
                v["confidence"] = round(random.uniform(0.4, 0.9), 3)
        elif qtype == "score":
            legend = v.get("legend", {})
            v["score"] = round(random.random() * (len(legend) - 1 if len(legend) > 1 else 0), 3)
            v["confidence"] = round(random.uniform(0.5, 0.9), 3)
    return body


# Scripted-mode state
_script_lock = threading.Lock()
_script_idx = 0
_script_data: list = []


def _load_script(path: str) -> None:
    global _script_data
    try:
        with open(path, "r", encoding="utf-8") as fh:
            _script_data = json.load(fh)
    except Exception as e:
        print(f"[mock] failed to load script {path}: {e}", file=sys.stderr, flush=True)
        _script_data = []


def _script_response(req_body: dict) -> dict:
    global _script_idx
    with _script_lock:
        if not _script_data:
            return _golden_response(req_body)
        resp = _script_data[_script_idx % len(_script_data)]
        _script_idx += 1
    return resp


def _select_response(req_body: dict) -> dict:
    mode = os.environ.get("TYPESAFE_MOCK_MODE", "golden").lower()
    if mode == "chaos":
        return _chaos_response(req_body)
    if mode == "scripted":
        return _script_response(req_body)
    return _golden_response(req_body)


class _MockHandler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        if self.path != PATH_SYSTEMONE:
            self.send_error(404, f"unknown path: {self.path}")
            return
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            self.send_error(401, "missing or invalid Authorization header")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_error(400, "invalid Content-Length")
            return
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            req_body = json.loads(raw)
        except json.JSONDecodeError:
            self.send_error(400, "invalid json body")
            return
        resp_body = json.dumps(_select_response(req_body)).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(resp_body)))
        self.end_headers()
        self.wfile.write(resp_body)

    def log_message(self, fmt: str, *args: object) -> None:
        pass


def serve(host: str = "127.0.0.1", port: int = 8765) -> HTTPServer:
    script_path = os.environ.get("TYPESAFE_MOCK_SCRIPT")
    if script_path:
        _load_script(script_path)
    server = HTTPServer((host, port), _MockHandler)
    print(f"[mock] listening on http://{host}:{port}  mode={os.environ.get('TYPESAFE_MOCK_MODE', 'golden')}", flush=True)
    return server


def main() -> int:
    parser = argparse.ArgumentParser(description="TypeSafe API mock backend")
    parser.add_argument("--port", type=int, default=int(os.environ.get("TYPESAFE_MOCK_PORT", "8765")))
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    server = serve(args.host, args.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

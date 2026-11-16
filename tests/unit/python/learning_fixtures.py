"""Shared seeding helpers for the learner batteries (RF-3109).

They replace the retired JSONL writers (`record_action` / `record_env` / `record_pair`) as FIXTURES by
writing through the production SQLite writers (`universes.write`, `pairs.append_pair`) — no mock.
"""
import os
import sys

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import pairs as pv          # noqa: E402
from learning import universes as uni     # noqa: E402
from learning.store import Store          # noqa: E402


def _write(root, kind, text, latent):
    store = Store(root)
    try:
        turn_id = uni.write(store, kind=kind, text=text, latent=latent)
        store.conn.commit()
        return {"ok": True, "id": turn_id}
    finally:
        store.close()


def seed_action(root, text, latent):
    return _write(root, "action", text, latent)


def seed_env(root, text, latent):
    return _write(root, "environment", text, latent)


def seed_pair(root, env_id, action_id, score, freq=1):
    store = Store(root)
    try:
        pv.append_pair(store, env_id=env_id, action_id=action_id, score=score, freq=freq)
        return {"ok": True}
    finally:
        store.close()

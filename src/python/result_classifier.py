"""src/python/result_classifier.py -- iopub result classifier (RF-305)."""
from enum import Enum
from typing import List, Dict, Any


class ResultKind(Enum):
    """Per Section 11.2 of the plan: 7 result kinds."""
    DATAFRAME = "DATAFRAME"
    IMAGE = "IMAGE"
    EXCEPTION = "EXCEPTION"
    SIDE_EFFECT = "SIDE_EFFECT"
    GENERATOR = "GENERATOR"
    TEXT = "TEXT"
    EMPTY = "EMPTY"


def _classify_one(msg: Dict[str, Any]) -> ResultKind:
    """Classify a single iopub message. Returns TEXT for unknown types."""
    msg_type = msg.get("msg_type", "") if isinstance(msg, dict) else ""
    content = msg.get("content", {}) if isinstance(msg, dict) else {}
    if not isinstance(content, dict):
        return ResultKind.TEXT

    if msg_type == "error":
        return ResultKind.EXCEPTION
    if msg_type == "stream":
        return ResultKind.SIDE_EFFECT
    if msg_type == "display_data" or msg_type == "execute_result":
        data = content.get("data", {})
        if isinstance(data, dict):
            if "image/png" in data or "image/jpeg" in data:
                return ResultKind.IMAGE
            if "application/python.pandas.dataframe" in data:
                return ResultKind.DATAFRAME
    if msg_type == "status":
        return ResultKind.EMPTY
    return ResultKind.TEXT


def classify_iopub(messages: List[Dict[str, Any]]) -> ResultKind:
    """Classify a list of iopub messages into a single ResultKind.

    First-classified wins (mixed messages default to the first non-empty kind).
    Returns EMPTY for an empty list. Never raises.
    """
    if not messages:
        return ResultKind.EMPTY
    for msg in messages:
        try:
            k = _classify_one(msg)
            if k != ResultKind.TEXT:  # prefer specific kind over generic TEXT
                return k
        except Exception:
            continue
    # If all are TEXT, return TEXT
    return ResultKind.TEXT

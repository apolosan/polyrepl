"""feeds helper pack — RSS / Atom / RDF via feedparser (Tier-1)."""
from typing import Any, List, Dict

import feedparser


def parse(url_or_path: str) -> Dict[str, Any]:
    """Parse an RSS/Atom/RDF feed from URL or local file path. Returns feedparser dict."""
    if url_or_path.startswith(("http://", "https://", "feed://")):
        return feedparser.parse(url_or_path)
    # treat as local path
    try:
        with open(url_or_path, "rb") as fh:
            return feedparser.parse(fh.read())
    except Exception as e:
        return {"bozo": True, "bozo_exception": e, "entries": []}


def entries(feed: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Return the list of entries from a parsed feed."""
    return feed.get("entries", [])


def latest(feed: Dict[str, Any], n: int = 10) -> List[Dict[str, Any]]:
    """Return the N most recent entries."""
    return feed.get("entries", [])[:n]

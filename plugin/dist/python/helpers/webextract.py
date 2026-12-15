"""webextract helper pack — clean web text via trafilatura (Tier-1)."""
from typing import Optional, Union

import trafilatura


def text(url_or_html: Union[str, str], *, include_comments: bool = False) -> str:
    """Extract main text from a URL or raw HTML. Returns "" on failure."""
    html = _load_html(url_or_html)
    if not html:
        return ""
    return trafilatura.extract(html, include_comments=include_comments) or ""


def metadata(url_or_html: Union[str, str]) -> dict:
    """Extract document metadata (title, author, date, etc.)."""
    html = _load_html(url_or_html)
    if not html:
        return {}
    return trafilatura.extract_metadata(html) or {}


def extract(html_or_path: str) -> str:
    """Alias for text() — kept for ergonomic naming."""
    return text(html_or_path)


def _load_html(url_or_html: str) -> str:
    """Load HTML from URL or pass through raw HTML."""
    if url_or_html.lstrip().startswith("<"):
        return url_or_html  # raw HTML
    try:
        downloaded = trafilatura.fetch_url(url_or_html)
        return downloaded or ""
    except Exception:
        return ""

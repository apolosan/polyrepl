"""pyrepl date helpers (RF-97).

Compressed API:
  dates.now()              → ISO 8601 UTC string (e.g. "2026-08-29T22:00:00Z")
  dates.today()            → ISO 8601 date string ("2026-08-29")
  dates.parse(s)           → datetime from ISO/RFC2822/fallback
  dates.format(dt, fmt="%Y-%m-%d") → strftime output
  dates.diff(a, b)         → seconds between two ISO strings (b - a)
  dates.shift(s, days=0, hours=0, minutes=0, seconds=0) → shifted ISO
  dates.unix_to_iso(t)     → ISO from unix timestamp
  dates.iso_to_unix(s)     → unix timestamp from ISO
"""
from __future__ import annotations
from datetime import datetime, timedelta, timezone


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def parse(s: str) -> datetime:
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return datetime.strptime(s, "%Y-%m-%d")


def format(dt: datetime, fmt: str = "%Y-%m-%d") -> str:
    return dt.strftime(fmt)


def diff(a: str, b: str) -> float:
    return (parse(b) - parse(a)).total_seconds()


def shift(s: str, days: int = 0, hours: int = 0, minutes: int = 0, seconds: int = 0) -> str:
    return (parse(s) + timedelta(days=days, hours=hours, minutes=minutes, seconds=seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")


def unix_to_iso(t: float) -> str:
    return datetime.fromtimestamp(t, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def iso_to_unix(s: str) -> float:
    return parse(s).timestamp()


# === Step 5 additions — python-dateutil wrappers ===
def parse_relaxed(s: str):
    """Parse a string using python-dateutil (handles natural language, RFC 2822, ISO, etc.).

    Returns a datetime or None if parsing fails. Requires the Tier-1
    `python-dateutil` package to be available (always pinned in requirements).
    """
    try:
        from dateutil import parser as _du
        return _du.parse(s)
    except Exception:
        return None


def relativedelta(a: str, b: str):
    """Return the relativedelta between two datetime strings (a, b).

    Returns a `dateutil.relativedelta.relativedelta` object exposing
    `.years`, `.months`, `.days`, `.hours`, `.minutes`, `.seconds`, `.microseconds`.
    """
    try:
        from dateutil import parser as _du
        from dateutil.relativedelta import relativedelta as _rd
        da = _du.parse(a) if isinstance(a, str) else a
        db = _du.parse(b) if isinstance(b, str) else b
        return _rd(da, db)
    except Exception:
        return None

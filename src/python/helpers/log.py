"""log helper pack — structured logging via loguru (Tier-1)."""
from typing import Any

import loguru


def info(msg: str, *args: Any, **kwargs: Any) -> None:
    loguru.logger.info(msg, *args, **kwargs)


def warning(msg: str, *args: Any, **kwargs: Any) -> None:
    loguru.logger.warning(msg, *args, **kwargs)


def error(msg: str, *args: Any, **kwargs: Any) -> None:
    loguru.logger.error(msg, *args, **kwargs)


def exception(msg: str = "Exception", *args: Any, **kwargs: Any) -> None:
    loguru.logger.exception(msg, *args, **kwargs)


def bind(**ctx: Any) -> "loguru.Logger":
    """Bind contextual fields to the logger."""
    return loguru.logger.bind(**ctx)


def add_sink(fn: Any) -> None:
    """Add a custom sink function (called for every log record)."""
    loguru.logger.add(fn)

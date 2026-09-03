"""retry helper pack — backoff decorators via tenacity (Tier-1)."""
from typing import Any, Callable, TypeVar

import tenacity

F = TypeVar("F", bound=Callable[..., Any])


def retry(
    fn: F,
    *,
    attempts: int = 3,
    backoff: str = "exponential",
    max_wait: float = 30.0,
) -> F:
    """Wrap a function with retry logic. `backoff` ∈ {"fixed", "exponential", "linear"}.

    Returns a wrapped function that retries up to `attempts` times on any exception.
    """
    if backoff == "fixed":
        waiter = tenacity.fixed
    elif backoff == "linear":
        waiter = tenacity.wait_linear(max=max_wait / max(1, attempts))
    else:  # exponential default
        waiter = tenacity.wait_exponential(multiplier=1, max=max_wait)
    retrying = tenacity.Retrying(stop=tenacity.stop_after_attempt(attempts), wait=waiter, reraise=True)
    return tenacity.retry(reraise=True)(fn) if False else tenacity.wrap(fn, retry=retrying)


# Expose Retrying class for advanced use
Retrying = tenacity.Retrying

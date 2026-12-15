"""resource helper pack — process limits via stdlib `resource` (engine surface, Unix only).

Used by the engine to set ulimits before exec:
  - cap memory (RSS / address space)
  - cap CPU time
  - cap file size written by the agent
"""
from typing import Optional

import resource


def set_memory_limit_mb(mb: int) -> None:
    """Hard cap on address space (RLIMIT_AS). Raises ValueError on Windows."""
    soft = mb * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (soft, soft))


def set_cpu_seconds(seconds: int) -> None:
    """Hard cap on CPU time (RLIMIT_CPU)."""
    resource.setrlimit(resource.RLIMIT_CPU, (seconds, seconds))


def set_file_size_limit_mb(mb: int) -> None:
    """Hard cap on file write size (RLIMIT_FSIZE)."""
    soft = mb * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_FSIZE, (soft, soft))


def get_memory_limit() -> Optional[int]:
    """Return current address-space limit (bytes) or None if unlimited."""
    try:
        soft, _hard = resource.getrlimit(resource.RLIMIT_AS)
        return soft
    except (ValueError, OSError):
        return None


def get_cpu_limit() -> Optional[int]:
    """Return current CPU-time limit (seconds) or None if unlimited."""
    try:
        soft, _hard = resource.getrlimit(resource.RLIMIT_CPU)
        return soft
    except (ValueError, OSError):
        return None

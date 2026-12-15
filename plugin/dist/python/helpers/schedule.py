"""schedule helper pack — in-memory cron via the `schedule` library (Tier-1)."""
import time
from typing import Callable, List, Any

import schedule

_JOBS: List[Any] = []  # track schedule jobs for cancel()


def every(seconds: int) -> Any:
    """Schedule a callable every N seconds. Returns a schedule.Job for further chaining."""
    job = schedule.every(seconds).seconds
    return job


def every_seconds(n: int) -> Any:
    """Convenience: every(n).seconds."""
    return schedule.every(n).seconds


def every_minutes(n: int) -> Any:
    """Convenience: every(n).minutes."""
    return schedule.every(n).minutes


def every_hours(n: int) -> Any:
    """Convenience: every(n).hours."""
    return schedule.every(n).hours


def do(job: Any, fn: Callable[[], Any]) -> Any:
    """Bind a function to a job. Returns the job."""
    return job.do(fn)


def run_pending() -> int:
    """Run all jobs whose time has come. Returns count of jobs run."""
    return schedule.run_pending()


def cancel(job: Any) -> Any:
    """Cancel a scheduled job."""
    return schedule.cancel_job(job)


def clear() -> None:
    """Clear all pending jobs."""
    schedule.clear()

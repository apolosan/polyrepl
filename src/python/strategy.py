"""src/python/strategy.py -- Execution strategy registry (RF-300 + RF-301).

Per Section 6 Step 4 + audit patch P-02. Strategies are SYNC (sub-step 9.1):
each strategy implements `execute_sync(bridge, code) -> TurnOutcome`. The
async/await mismatch flagged in F-B01 is avoided by construction.
"""
from dataclasses import dataclass
from typing import Protocol, runtime_checkable, Dict, Optional, Any

from intent import Intent  # noqa: E402


@dataclass
class TurnOutcome:
    """Result of a strategy execution (RF-300)."""
    output: str
    error: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = None


@runtime_checkable
class Strategy(Protocol):
    """Per audit F-B01: strategies are SYNC, not async. @runtime_checkable enables isinstance checks in tests."""
    def execute_sync(self, bridge, code: str, nonce: str) -> TurnOutcome: ...


class _DefaultStrategy:
    """Pass-through strategy: dispatches the cell to the bridge as a normal turn."""
    def execute_sync(self, bridge, code: str, nonce: str) -> TurnOutcome:
        return bridge.run_turn(code, nonce)


class _StreamingStrategy:
    """For STREAMING_LONG: same as default but marks metadata for the bridge."""
    def execute_sync(self, bridge, code: str, nonce: str) -> TurnOutcome:
        out = bridge.run_turn(code, nonce)
        if out.metadata is None:
            out.metadata = {}
        out.metadata["streaming"] = True
        return out


class _AsyncStrategy:
    """For ASYNC_CONCURRENT: marks metadata; bridge handles the async coroutine."""
    def execute_sync(self, bridge, code: str, nonce: str) -> TurnOutcome:
        out = bridge.run_turn(code, nonce)
        if out.metadata is None:
            out.metadata = {}
        out.metadata["async"] = True
        return out


class StrategyRegistry:
    """Maps Intent -> Strategy. Per audit P-02: SYNC dispatch only."""
    def __init__(self, bridge):
        self.bridge = bridge
        self._strategies: Dict[Intent, Strategy] = {
            Intent.STREAMING_LONG: _StreamingStrategy(),
            Intent.ASYNC_CONCURRENT: _AsyncStrategy(),
        }
        self._default = _DefaultStrategy()

    def execute(self, intent, code: str, nonce: str) -> TurnOutcome:
        """Dispatch the code to the strategy registered for `intent`.

        Falls back to the default strategy if no specific strategy is registered
        or if `intent` is an unknown enum value.
        """
        strategy = self._strategies.get(intent, self._default)
        return strategy.execute_sync(self.bridge, code, nonce)

    def execute_sync(self, intent, code: str, nonce: str) -> TurnOutcome:
        # Per F-B01: explicit SYNC method (no async)
        return self.execute(intent, code, nonce)


def get_default() -> Strategy:
    return _DefaultStrategy()

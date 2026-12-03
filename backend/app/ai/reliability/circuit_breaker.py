from dataclasses import dataclass
from enum import Enum
import time
from typing import Optional


class CircuitState(str, Enum):
    CLOSED = "CLOSED"
    OPEN = "OPEN"
    HALF_OPEN = "HALF_OPEN"


@dataclass
class CircuitRecord:
    state: CircuitState = CircuitState.CLOSED
    consecutive_failures: int = 0
    opened_at: Optional[float] = None
    last_failure_at: Optional[float] = None
    half_open_probe_in_flight: bool = False


class CircuitBreakerManager:
    def __init__(self, failure_threshold: int = 3, recovery_timeout_seconds: float = 30.0) -> None:
        self.failure_threshold = failure_threshold
        self.recovery_timeout_seconds = recovery_timeout_seconds
        self._circuits: dict[str, CircuitRecord] = {}

    def _get_record(self, key: str) -> CircuitRecord:
        if key not in self._circuits:
            self._circuits[key] = CircuitRecord()
        return self._circuits[key]

    def get_state(self, key: str) -> CircuitState:
        rec = self._get_record(key)
        if rec.state == CircuitState.OPEN and rec.opened_at is not None:
            if time.monotonic() - rec.opened_at >= self.recovery_timeout_seconds:
                rec.state = CircuitState.HALF_OPEN
                rec.half_open_probe_in_flight = False
        return rec.state

    def can_execute(self, key: str) -> bool:
        state = self.get_state(key)
        rec = self._get_record(key)
        if state == CircuitState.CLOSED:
            return True
        if state == CircuitState.OPEN:
            return False
        if not rec.half_open_probe_in_flight:
            rec.half_open_probe_in_flight = True
            return True
        return False

    def record_success(self, key: str) -> None:
        rec = self._get_record(key)
        rec.state = CircuitState.CLOSED
        rec.consecutive_failures = 0
        rec.opened_at = None
        rec.half_open_probe_in_flight = False

    def record_failure(self, key: str, counts_toward_breaker: bool = True) -> None:
        rec = self._get_record(key)
        rec.half_open_probe_in_flight = False
        if not counts_toward_breaker:
            return
        now = time.monotonic()
        rec.last_failure_at = now
        if rec.state == CircuitState.HALF_OPEN:
            rec.state = CircuitState.OPEN
            rec.opened_at = now
            rec.consecutive_failures = self.failure_threshold
            return
        rec.consecutive_failures += 1
        if rec.consecutive_failures >= self.failure_threshold:
            rec.state = CircuitState.OPEN
            rec.opened_at = now

    def reset(self, key: Optional[str] = None) -> None:
        if key:
            self._circuits.pop(key, None)
        else:
            self._circuits.clear()


circuit_breaker = CircuitBreakerManager()

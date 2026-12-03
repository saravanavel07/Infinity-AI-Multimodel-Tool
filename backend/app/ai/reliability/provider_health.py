from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional

from .circuit_breaker import CircuitState


@dataclass
class _HealthStats:
    model_id: str
    provider: str
    total_requests: int = 0
    success_count: int = 0
    failure_count: int = 0
    timeout_count: int = 0
    retry_count: int = 0
    fallback_count: int = 0
    total_latency_ms: float = 0.0
    last_http_status: Optional[int] = None
    last_error_category: Optional[str] = None
    last_success_at: Optional[str] = None


class ProviderHealthTracker:
    def __init__(self) -> None:
        self._stats: dict[str, _HealthStats] = {}

    def _get(self, model_id: str, provider: str) -> _HealthStats:
        key = f"{provider}:{model_id}"
        if key not in self._stats:
            self._stats[key] = _HealthStats(model_id=model_id, provider=provider)
        return self._stats[key]

    def record_success(self, model_id: str, provider: str, latency_ms: float) -> None:
        s = self._get(model_id, provider)
        s.total_requests += 1
        s.success_count += 1
        s.total_latency_ms += max(0.0, latency_ms)
        s.last_http_status = 200
        s.last_error_category = None
        s.last_success_at = datetime.now(timezone.utc).isoformat()

    def record_failure(
        self,
        model_id: str,
        provider: str,
        http_status: Optional[int],
        category: str,
        is_timeout: bool,
    ) -> None:
        s = self._get(model_id, provider)
        s.total_requests += 1
        s.failure_count += 1
        if is_timeout:
            s.timeout_count += 1
        s.last_http_status = http_status
        s.last_error_category = category

    def record_retry(self, model_id: str, provider: str) -> None:
        self._get(model_id, provider).retry_count += 1

    def record_fallback(self, model_id: str, provider: str) -> None:
        self._get(model_id, provider).fallback_count += 1

    def get_metrics(self, model_id: str, provider: str, circuit_state: CircuitState) -> dict:
        s = self._get(model_id, provider)
        success_rate = round((s.success_count / s.total_requests) * 100) if s.total_requests > 0 else 100
        avg_latency = round(s.total_latency_ms / s.success_count) if s.success_count > 0 else 0
        observed = "unavailable" if circuit_state == CircuitState.OPEN else (
            "degraded" if (circuit_state == CircuitState.HALF_OPEN or (s.total_requests >= 2 and success_rate < 80)) else "healthy"
        )
        return {
            "modelId": model_id,
            "provider": provider,
            "totalRequests": s.total_requests,
            "successCount": s.success_count,
            "failureCount": s.failure_count,
            "timeoutCount": s.timeout_count,
            "retryCount": s.retry_count,
            "fallbackCount": s.fallback_count,
            "successRate": success_rate,
            "avgLatencyMs": avg_latency,
            "lastHttpStatus": s.last_http_status,
            "lastErrorCategory": s.last_error_category,
            "lastSuccessAt": s.last_success_at,
            "circuitState": circuit_state.value,
            "observedStatus": observed,
        }

    def list_all(self, get_circuit_state) -> list[dict]:
        return [
            self.get_metrics(s.model_id, s.provider, get_circuit_state(f"{s.provider}:{s.model_id}"))
            for s in self._stats.values()
        ]


provider_health = ProviderHealthTracker()

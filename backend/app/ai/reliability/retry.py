from dataclasses import dataclass, field
import random
import time

from .error_classifier import ClassifiedError


@dataclass
class RetryPolicyConfig:
    max_retries: int = 2
    backoff_schedule_seconds: list[float] = field(default_factory=lambda: [1.0, 2.0, 4.0])
    max_request_duration_seconds: float = 90.0
    jitter_ratio: float = 0.2


DEFAULT_RETRY_POLICY = RetryPolicyConfig()


def compute_retry_delay_seconds(
    attempt_index: int,
    classified: ClassifiedError,
    policy: RetryPolicyConfig = DEFAULT_RETRY_POLICY,
) -> float:
    if classified.retry_after_ms and classified.retry_after_ms > 0:
        return min(float(classified.retry_after_ms) / 1000.0, 10.0)
    idx = min(max(attempt_index, 0), len(policy.backoff_schedule_seconds) - 1)
    base = policy.backoff_schedule_seconds[idx]
    spread = base * policy.jitter_ratio
    jitter = random.uniform(-spread, spread)
    return max(0.05, round(base + jitter, 3))


def sleep_seconds(seconds: float) -> None:
    if seconds > 0:
        time.sleep(seconds)

from dataclasses import dataclass
from typing import Any, Callable, Optional
import time

from ..models.capabilities import InputModality
from ..routing.model_router import route_compatible_models, select_next_fallback_model
from .circuit_breaker import CircuitBreakerManager, circuit_breaker
from .error_classifier import ClassifiedError, classify_provider_error
from .provider_health import provider_health
from .retry import DEFAULT_RETRY_POLICY, RetryPolicyConfig, compute_retry_delay_seconds, sleep_seconds


@dataclass
class RecoveryResult:
    success: bool
    model_id: str
    response_text: str
    failover_used: bool
    attempted_models: list[str]
    retry_attempts: int
    error: Optional[ClassifiedError] = None


def execute_with_reliability(
    prompt: str,
    invoke_fn: Callable[[str], str],
    preferred_model_id: Optional[str] = None,
    required_modalities: list[InputModality] | None = None,
    retry_policy: RetryPolicyConfig = DEFAULT_RETRY_POLICY,
    registry_override: Optional[list[dict[str, Any]]] = None,
    breaker: CircuitBreakerManager = circuit_breaker,
    sleep_fn: Callable[[float], None] = sleep_seconds,
) -> RecoveryResult:
    modalities = required_modalities or ["text"]
    started = time.monotonic()
    decision = route_compatible_models(
        preferred_model_id=preferred_model_id,
        required_modalities=modalities,
        registry_override=registry_override,
    )
    if not decision.primary:
        return RecoveryResult(
            success=False,
            model_id=preferred_model_id or "",
            response_text="",
            failover_used=False,
            attempted_models=[],
            retry_attempts=0,
            error=ClassifiedError(
                category="unsupported_modality",
                http_status=503,
                retryable=False,
                fallback_eligible=False,
                skip_same_provider=False,
                user_message="No configured AI models are currently available for the requested capabilities.",
                internal_detail="; ".join(decision.rejection_reasons),
            ),
        )

    current_model: Optional[dict[str, Any]] = decision.primary
    attempted_models: list[str] = []
    excluded_providers: list[str] = []
    total_retries = 0
    failover_used = False
    last_error: Optional[ClassifiedError] = None

    while current_model is not None:
        attempted_models.append(current_model["id"])
        circuit_key = f"{current_model['provider']}:{current_model['id']}"
        attempt = 0
        should_fallback = False

        while attempt <= retry_policy.max_retries:
            if time.monotonic() - started > retry_policy.max_request_duration_seconds:
                return RecoveryResult(
                    success=False,
                    model_id=current_model["id"],
                    response_text="",
                    failover_used=failover_used,
                    attempted_models=attempted_models,
                    retry_attempts=total_retries,
                    error=ClassifiedError(
                        category="timeout",
                        http_status=504,
                        retryable=False,
                        fallback_eligible=False,
                        skip_same_provider=False,
                        user_message="Maximum request duration reached while recovering from provider delays.",
                        internal_detail="max_request_duration_seconds exceeded",
                    ),
                )

            call_start = time.monotonic()
            try:
                text = invoke_fn(current_model["id"])
                breaker.record_success(circuit_key)
                provider_health.record_success(
                    current_model["id"],
                    current_model["provider"],
                    (time.monotonic() - call_start) * 1000.0,
                )
                return RecoveryResult(
                    success=True,
                    model_id=current_model["id"],
                    response_text=text,
                    failover_used=failover_used,
                    attempted_models=attempted_models,
                    retry_attempts=total_retries,
                )
            except Exception as exc:
                classified = classify_provider_error(exc)
                last_error = classified
                counts = classified.category in ("transient_overload", "rate_limit", "timeout", "server_error")
                breaker.record_failure(circuit_key, counts)
                provider_health.record_failure(
                    current_model["id"],
                    current_model["provider"],
                    classified.http_status,
                    classified.category,
                    classified.category == "timeout",
                )

                if not classified.retryable and not classified.fallback_eligible:
                    return RecoveryResult(
                        success=False,
                        model_id=current_model["id"],
                        response_text="",
                        failover_used=failover_used,
                        attempted_models=attempted_models,
                        retry_attempts=total_retries,
                        error=classified,
                    )

                if not classified.retryable and classified.fallback_eligible:
                    should_fallback = True
                    break

                if attempt < retry_policy.max_retries:
                    delay = compute_retry_delay_seconds(attempt, classified, retry_policy)
                    if (time.monotonic() - started + delay) > retry_policy.max_request_duration_seconds:
                        should_fallback = True
                        break
                    total_retries += 1
                    attempt += 1
                    provider_health.record_retry(current_model["id"], current_model["provider"])
                    sleep_fn(delay)
                    continue

                should_fallback = classified.fallback_eligible
                break

        if not should_fallback:
            break

        next_model = select_next_fallback_model(
            failed_model=current_model,
            skip_same_provider=last_error.skip_same_provider if last_error else False,
            required_modalities=modalities,
            attempted_model_ids=attempted_models,
            excluded_providers=excluded_providers,
            registry_override=registry_override,
        )
        if not next_model:
            break

        if last_error and last_error.skip_same_provider and current_model["provider"] not in excluded_providers:
            excluded_providers.append(current_model["provider"])

        provider_health.record_fallback(current_model["id"], current_model["provider"])
        failover_used = True
        current_model = next_model

    return RecoveryResult(
        success=False,
        model_id=attempted_models[-1] if attempted_models else (preferred_model_id or ""),
        response_text="",
        failover_used=failover_used,
        attempted_models=attempted_models,
        retry_attempts=total_retries,
        error=last_error,
    )

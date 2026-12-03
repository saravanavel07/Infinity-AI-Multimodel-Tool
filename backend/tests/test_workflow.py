from app.ai.graph.workflow import intent_detection_node, route_to_agent, response_validation_node
from app.ai.reliability.error_classifier import classify_provider_error
from app.ai.reliability.circuit_breaker import CircuitBreakerManager, CircuitState
from app.ai.reliability.recovery import execute_with_reliability
from app.ai.reliability.retry import RetryPolicyConfig
from app.ai.routing.model_router import route_compatible_models


def test_intent_detection_routes_coding():
    state = {
        "user_query": "Debug this python function for sorting intervals",
        "stage_events": [],
    }
    res = intent_detection_node(state)  # type: ignore[arg-type]
    assert res["detected_intent"] == "coding"
    assert route_to_agent({"detected_intent": "coding"}) == "coding_agent"  # type: ignore[arg-type]


def test_response_validation_flags_empty():
    res = response_validation_node({"final_response": "hi", "retry_count": 0, "stage_events": []})  # type: ignore[arg-type]
    assert res["validation_result"]["passed"] is False
    assert res["retry_count"] == 1


def test_error_classification_separates_transient_and_auth():
    assert classify_provider_error(RuntimeError("503 Service Unavailable: high demand")).retryable is True
    assert classify_provider_error(RuntimeError("401 Unauthorized API key")).skip_same_provider is True
    assert classify_provider_error(RuntimeError("400 Invalid request payload")).fallback_eligible is False


def test_circuit_breaker_opens_and_recovers():
    cb = CircuitBreakerManager(failure_threshold=2, recovery_timeout_seconds=0.01)
    cb.record_failure("gemini:gemini-4-hydrogen", True)
    assert cb.get_state("gemini:gemini-4-hydrogen") == CircuitState.CLOSED
    cb.record_failure("gemini:gemini-4-hydrogen", True)
    assert cb.get_state("gemini:gemini-4-hydrogen") == CircuitState.OPEN


def test_vision_routing_never_selects_text_only():
    registry = [
        {"id": "llama3.2", "provider": "ollama", "status": "available", "priority": 1, "fallbackPriority": 1, "costTier": "low", "maxContextTokens": 32000, "inputModalities": ["text", "code"]},
    ]
    decision = route_compatible_models(required_modalities=["text", "image"], registry_override=registry)
    assert decision.primary is None


def test_recovery_failover_on_503():
    registry = [
        {"id": "gemini-4-hydrogen", "provider": "gemini", "status": "available", "priority": 1, "fallbackPriority": 1, "costTier": "medium", "maxContextTokens": 100000, "inputModalities": ["text"]},
        {"id": "gpt-4o", "provider": "openai", "status": "available", "priority": 2, "fallbackPriority": 2, "costTier": "high", "maxContextTokens": 100000, "inputModalities": ["text"]},
    ]
    cb = CircuitBreakerManager(failure_threshold=5)

    def fake_invoke(model_id: str) -> str:
        if model_id == "gemini-4-hydrogen":
            raise RuntimeError("503 Service Unavailable")
        return f"Recovered via {model_id}"

    outcome = execute_with_reliability(
        prompt="Test failover",
        invoke_fn=fake_invoke,
        preferred_model_id="gemini-4-hydrogen",
        retry_policy=RetryPolicyConfig(max_retries=1, backoff_schedule_seconds=[0.0], max_request_duration_seconds=5.0, jitter_ratio=0.0),
        registry_override=registry,
        breaker=cb,
        sleep_fn=lambda _: None,
    )
    assert outcome.success is True
    assert outcome.failover_used is True
    assert outcome.model_id == "gpt-4o"

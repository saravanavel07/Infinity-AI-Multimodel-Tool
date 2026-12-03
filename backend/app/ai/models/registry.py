from dataclasses import dataclass
from typing import Optional
import os

from .capabilities import CostTier, InputModality, OutputModality
from ..reliability.circuit_breaker import CircuitState, circuit_breaker
from ..reliability.provider_health import provider_health


@dataclass
class ModelDefinition:
    id: str
    label: str
    provider: str
    role: str
    api_endpoint: str
    auth_env_var: Optional[str]
    timeout_seconds: float
    priority: int
    fallback_priority: int
    cost_tier: CostTier
    max_context_tokens: int
    capabilities: list[str]
    input_modalities: list[InputModality]
    output_modalities: list[OutputModality]
    is_default: bool = False


MODEL_CATALOG: list[ModelDefinition] = [
    ModelDefinition(
        id="gemini-4-hydrogen",
        label="Gemini 4 Hydrogen",
        provider="gemini",
        role="Primary multimodal reasoning and orchestration engine",
        api_endpoint="https://generativelanguage.googleapis.com",
        auth_env_var="GEMINI_API_KEY",
        timeout_seconds=45.0,
        priority=1,
        fallback_priority=1,
        cost_tier="medium",
        max_context_tokens=1_000_000,
        capabilities=["text", "vision", "pdf", "audio", "video", "code", "structured_json", "search_grounding"],
        input_modalities=["text", "image", "pdf", "audio", "video", "code"],
        output_modalities=["text", "structured_json"],
        is_default=True,
    ),
    ModelDefinition(
        id="gemini-3.1-flash-lite",
        label="Gemini 3.1 Flash-Lite",
        provider="gemini",
        role="Low-latency text, coding, and intent/validation model",
        api_endpoint="https://generativelanguage.googleapis.com",
        auth_env_var="GEMINI_API_KEY",
        timeout_seconds=30.0,
        priority=2,
        fallback_priority=2,
        cost_tier="low",
        max_context_tokens=1_000_000,
        capabilities=["text", "vision", "pdf", "code", "structured_json"],
        input_modalities=["text", "image", "pdf", "code"],
        output_modalities=["text", "structured_json"],
    ),
    ModelDefinition(
        id="gpt-4o",
        label="GPT-4o",
        provider="openai",
        role="Cross-provider multimodal secondary fallback",
        api_endpoint="https://api.openai.com/v1/chat/completions",
        auth_env_var="OPENAI_API_KEY",
        timeout_seconds=45.0,
        priority=3,
        fallback_priority=3,
        cost_tier="high",
        max_context_tokens=128_000,
        capabilities=["text", "vision", "code", "structured_json"],
        input_modalities=["text", "image", "code"],
        output_modalities=["text", "structured_json"],
    ),
    ModelDefinition(
        id="claude-sonnet-4-20250514",
        label="Claude Sonnet 4",
        provider="anthropic",
        role="Cross-provider coding and reasoning secondary fallback",
        api_endpoint="https://api.anthropic.com/v1/messages",
        auth_env_var="ANTHROPIC_API_KEY",
        timeout_seconds=45.0,
        priority=4,
        fallback_priority=4,
        cost_tier="high",
        max_context_tokens=200_000,
        capabilities=["text", "vision", "pdf", "code"],
        input_modalities=["text", "image", "pdf", "code"],
        output_modalities=["text"],
    ),
    ModelDefinition(
        id="Qwen/Qwen2.5-72B-Instruct",
        label="Qwen 2.5 72B Instruct",
        provider="huggingface",
        role="Open-source Hugging Face reasoning fallback",
        api_endpoint="https://router.huggingface.co/v1/chat/completions",
        auth_env_var="HUGGINGFACE_API_KEY",
        timeout_seconds=45.0,
        priority=5,
        fallback_priority=5,
        cost_tier="low",
        max_context_tokens=32_768,
        capabilities=["text", "code", "reasoning"],
        input_modalities=["text", "code"],
        output_modalities=["text"],
    ),
    ModelDefinition(
        id="llama3.2",
        label="Ollama Local Runtime",
        provider="ollama",
        role="Tertiary local offline fallback",
        api_endpoint=os.getenv("OLLAMA_BASE_URL", "http://localhost:11434"),
        auth_env_var="OLLAMA_BASE_URL",
        timeout_seconds=60.0,
        priority=6,
        fallback_priority=6,
        cost_tier="low",
        max_context_tokens=32_768,
        capabilities=["text", "code"],
        input_modalities=["text", "code"],
        output_modalities=["text"],
    ),
]


def _is_env_configured(env_var: Optional[str]) -> bool:
    if not env_var:
        return True
    return bool(os.getenv(env_var, "").strip())


def get_registered_models() -> list[dict]:
    result: list[dict] = []
    for item in MODEL_CATALOG:
        configured = _is_env_configured(item.auth_env_var)
        circuit_key = f"{item.provider}:{item.id}"
        c_state = circuit_breaker.get_state(circuit_key)
        health = provider_health.get_metrics(item.id, item.provider, c_state)

        if not configured:
            status = "unconfigured"
            reason = f"Requires {item.auth_env_var}"
        elif c_state == CircuitState.OPEN:
            status = "circuit_open"
            reason = "Circuit breaker open after repeated provider failures"
        elif c_state == CircuitState.HALF_OPEN or health["observedStatus"] == "degraded":
            status = "degraded"
            reason = "Recovering or experiencing elevated latency/errors"
        else:
            status = "available"
            reason = "Configured and healthy"

        result.append(
            {
                "id": item.id,
                "label": item.label,
                "provider": item.provider,
                "role": item.role,
                "apiEndpoint": item.api_endpoint,
                "authEnvVar": item.auth_env_var,
                "timeoutMs": int(item.timeout_seconds * 1000),
                "priority": item.priority,
                "fallbackPriority": item.fallback_priority,
                "costTier": item.cost_tier,
                "maxContextTokens": item.max_context_tokens,
                "capabilities": item.capabilities,
                "inputModalities": item.input_modalities,
                "outputModalities": item.output_modalities,
                "status": status,
                "statusReason": reason,
                "isDefault": item.is_default,
                "health": health,
            }
        )
    return result


def get_model_info(model_id: str) -> Optional[dict]:
    for m in get_registered_models():
        if m["id"] == model_id:
            return m
    return None

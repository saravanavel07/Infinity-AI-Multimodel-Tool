from dataclasses import dataclass
from typing import Any, Optional

from ..models.capabilities import InputModality
from ..models.registry import get_registered_models


@dataclass
class RoutingDecision:
    primary: Optional[dict[str, Any]]
    candidates: list[dict[str, Any]]
    rejection_reasons: list[str]


def is_model_compatible(
    model: dict[str, Any],
    required_modalities: list[InputModality],
    estimated_tokens: int = 0,
    allow_high_cost: bool = True,
) -> tuple[bool, Optional[str]]:
    if model.get("status") == "unconfigured":
        return False, f"{model['id']} is unconfigured"
    if model.get("status") == "circuit_open":
        return False, f"{model['id']} circuit breaker is OPEN"

    supported = set(model.get("inputModalities", []))
    missing = [m for m in required_modalities if m not in supported]
    if missing:
        return False, f"{model['id']} lacks required modality: {', '.join(missing)}"

    if estimated_tokens > int(model.get("maxContextTokens", 0)):
        return False, f"{model['id']} context window exceeded"

    if not allow_high_cost and model.get("costTier") == "high":
        return False, f"{model['id']} blocked by cost tier policy"

    return True, None


def route_compatible_models(
    preferred_model_id: Optional[str] = None,
    required_modalities: list[InputModality] | None = None,
    estimated_tokens: int = 0,
    allow_high_cost: bool = True,
    registry_override: Optional[list[dict[str, Any]]] = None,
) -> RoutingDecision:
    modalities = required_modalities or ["text"]
    catalog = registry_override if registry_override is not None else get_registered_models()
    compatible: list[dict[str, Any]] = []
    rejections: list[str] = []

    for m in catalog:
        ok, reason = is_model_compatible(m, modalities, estimated_tokens, allow_high_cost)
        if ok:
            compatible.append(m)
        elif reason:
            rejections.append(reason)

    compatible.sort(key=lambda item: (item.get("priority", 99), item.get("fallbackPriority", 99)))

    if preferred_model_id:
        preferred = next((m for m in compatible if m["id"] == preferred_model_id), None)
        if preferred:
            ordered = [preferred] + [m for m in compatible if m["id"] != preferred["id"]]
            return RoutingDecision(primary=preferred, candidates=ordered, rejection_reasons=rejections)

    return RoutingDecision(
        primary=compatible[0] if compatible else None,
        candidates=compatible,
        rejection_reasons=rejections,
    )


def select_next_fallback_model(
    failed_model: dict[str, Any],
    skip_same_provider: bool,
    required_modalities: list[InputModality],
    attempted_model_ids: list[str],
    excluded_providers: list[str],
    estimated_tokens: int = 0,
    allow_high_cost: bool = True,
    registry_override: Optional[list[dict[str, Any]]] = None,
) -> Optional[dict[str, Any]]:
    decision = route_compatible_models(
        required_modalities=required_modalities,
        estimated_tokens=estimated_tokens,
        allow_high_cost=allow_high_cost,
        registry_override=registry_override,
    )

    attempted = set(attempted_model_ids)
    excluded = set(excluded_providers)
    if skip_same_provider:
        excluded.add(failed_model["provider"])

    pool = [
        m for m in decision.candidates
        if m["id"] not in attempted and m["provider"] not in excluded
    ]
    if not pool:
        return None

    cross_provider = [m for m in pool if m["provider"] != failed_model["provider"]]
    if cross_provider:
        cross_provider.sort(key=lambda m: m.get("fallbackPriority", 99))
        return cross_provider[0]

    pool.sort(key=lambda m: m.get("fallbackPriority", 99))
    return pool[0]

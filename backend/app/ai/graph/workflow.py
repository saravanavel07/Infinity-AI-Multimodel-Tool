from typing import Any
import time
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph

from .state import InfinityGraphState, IntentType
from ..evaluation.response_validator import validate_response
from ..models.adapters import invoke_model_single_attempt
from ..models.registry import get_model_info
from ..reliability.circuit_breaker import circuit_breaker
from ..reliability.error_classifier import classify_provider_error
from ..reliability.provider_health import provider_health
from ..reliability.retry import DEFAULT_RETRY_POLICY, ClassifiedError, compute_retry_delay_seconds, sleep_seconds
from ..routing.model_router import route_compatible_models, select_next_fallback_model


def input_processing_node(state: InfinityGraphState) -> dict[str, Any]:
    events = list(state.get("stage_events", []))
    events.append({"stage": "Input Processing", "status": "completed", "detail": "Normalized query and context."})
    return {"stage_events": events}


def intent_detection_node(state: InfinityGraphState) -> dict[str, Any]:
    query = state["user_query"].lower()
    intent: IntentType = "conversational"
    if any(k in query for k in ("code", "debug", "python", "typescript", "function")):
        intent = "coding"
    elif any(k in query for k in ("csv", "dataset", "chart", "statistics")):
        intent = "data_analysis"
    elif any(k in query for k in ("pdf", "document", "contract")):
        intent = "document"
    elif any(k in query for k in ("research", "compare", "citations", "sources")):
        intent = "research"

    events = list(state.get("stage_events", []))
    events.append({"stage": "Intent Detection", "status": "completed", "detail": f"Detected intent: {intent}"})
    return {"detected_intent": intent, "stage_events": events}


def model_selection_node(state: InfinityGraphState) -> dict[str, Any]:
    modalities = state.get("required_modalities") or ["text"]
    decision = route_compatible_models(
        preferred_model_id=state.get("selected_model"),
        required_modalities=modalities,  # type: ignore[arg-type]
    )
    chosen = decision.primary["id"] if decision.primary else state.get("selected_model", "gemini-4-hydrogen")
    events = list(state.get("stage_events", []))
    events.append({"stage": "Model Selection", "status": "completed", "detail": f"Selected {chosen}"})
    return {"selected_model": chosen, "stage_events": events}


def provider_health_node(state: InfinityGraphState) -> dict[str, Any]:
    events = list(state.get("stage_events", []))
    model_id = state.get("selected_model", "gemini-4-hydrogen")
    info = get_model_info(model_id)
    if not info:
        events.append({"stage": "Provider Health", "status": "failed", "detail": f"{model_id} not registered"})
        return {
            "execution_error": {
                "category": "model_not_found",
                "http_status": 404,
                "retryable": False,
                "fallback_eligible": True,
                "skip_same_provider": False,
                "user_message": "Requested model is not registered.",
            },
            "stage_events": events,
        }
    key = f"{info['provider']}:{info['id']}"
    if not circuit_breaker.can_execute(key):
        events.append({"stage": "Provider Health", "status": "retried", "detail": f"{model_id} circuit open; routing fallback"})
        return {
            "execution_error": {
                "category": "transient_overload",
                "http_status": 503,
                "retryable": False,
                "fallback_eligible": True,
                "skip_same_provider": False,
                "user_message": "Circuit breaker open for selected model.",
            },
            "stage_events": events,
        }
    events.append({"stage": "Provider Health", "status": "completed", "detail": f"{model_id} circuit healthy"})
    return {"execution_error": None, "stage_events": events}


def model_execution_node(state: InfinityGraphState) -> dict[str, Any]:
    model_id = state.get("selected_model", "gemini-4-hydrogen")
    info = get_model_info(model_id)
    provider = info["provider"] if info else "gemini"
    circuit_key = f"{provider}:{model_id}"
    attempted = list(state.get("attempted_models", []))
    if model_id not in attempted:
        attempted.append(model_id)

    directive_map = {
        "research": ("Research Agent", "Synthesize verified evidence and cite retrieved context."),
        "coding": ("Coding Agent", "Generate clean, modular, security-checked code."),
        "data_analysis": ("Data Analysis Agent", "Perform statistical analysis and summarize patterns."),
        "document": ("Document Agent", "Extract structured information from supplied documents."),
        "multimodal": ("Multimodal Agent", "Connect visual and audio observations to the query."),
        "multi_agent": ("Workflow Coordinator", "Coordinate multi-step task synthesis."),
    }
    agent_name, directive = directive_map.get(
        state.get("detected_intent", "conversational"),
        ("Conversational Engine", "Provide a clear, accurate response."),
    )

    prompt = f"{directive}\n\nUser Query: {state['user_query']}"
    if state.get("uploaded_context"):
        prompt += f"\n\nContext:\n{state['uploaded_context']}"

    started = time.monotonic()
    events = list(state.get("stage_events", []))
    try:
        text = invoke_model_single_attempt(
            model_id,
            prompt,
            required_modalities=state.get("required_modalities") or ["text"],  # type: ignore[arg-type]
        )
        circuit_breaker.record_success(circuit_key)
        provider_health.record_success(model_id, provider, (time.monotonic() - started) * 1000.0)
        events.append({"stage": f"Agent Execution ({agent_name})", "status": "completed", "detail": f"Model: {model_id}"})
        return {
            "agent_used": agent_name,
            "final_response": text,
            "attempted_models": attempted,
            "execution_error": None,
            "stage_events": events,
        }
    except Exception as exc:
        classified = classify_provider_error(exc)
        counts = classified.category in ("transient_overload", "rate_limit", "timeout", "server_error")
        circuit_breaker.record_failure(circuit_key, counts)
        provider_health.record_failure(
            model_id,
            provider,
            classified.http_status,
            classified.category,
            classified.category == "timeout",
        )
        events.append({"stage": f"Agent Execution ({agent_name})", "status": "failed", "detail": f"{model_id}: {classified.category}"})
        return {
            "agent_used": agent_name,
            "attempted_models": attempted,
            "execution_error": {
                "category": classified.category,
                "http_status": classified.http_status,
                "retryable": classified.retryable,
                "fallback_eligible": classified.fallback_eligible,
                "skip_same_provider": classified.skip_same_provider,
                "user_message": classified.user_message,
                "retry_after_ms": classified.retry_after_ms,
            },
            "stage_events": events,
        }


def route_after_provider_health(state: InfinityGraphState) -> str:
    if state.get("execution_error"):
        return "fallback_routing_node"
    return "model_execution_node"


def route_after_execution(state: InfinityGraphState) -> str:
    if state.get("execution_error"):
        return "error_classification_node"
    return "response_validation_node"


def error_classification_node(state: InfinityGraphState) -> dict[str, Any]:
    err = state.get("execution_error") or {}
    events = list(state.get("stage_events", []))
    events.append({
        "stage": "Error Classification",
        "status": "completed",
        "detail": f"{err.get('category', 'unknown')} (HTTP {err.get('http_status', 500)})",
    })
    return {"stage_events": events}


def route_after_error_classification(state: InfinityGraphState) -> str:
    err = state.get("execution_error") or {}
    retries = state.get("provider_retry_count", 0)
    if err.get("retryable") and retries < DEFAULT_RETRY_POLICY.max_retries:
        return "retry_node"
    if err.get("fallback_eligible"):
        return "fallback_routing_node"
    return "finalize_response_node"


def retry_node(state: InfinityGraphState) -> dict[str, Any]:
    err = state.get("execution_error") or {}
    retries = state.get("provider_retry_count", 0)
    classified = ClassifiedError(
        category=err.get("category", "transient_overload"),
        http_status=err.get("http_status", 503),
        retryable=bool(err.get("retryable", True)),
        fallback_eligible=bool(err.get("fallback_eligible", True)),
        skip_same_provider=bool(err.get("skip_same_provider", False)),
        user_message=err.get("user_message", "Retrying request..."),
        internal_detail="",
        retry_after_ms=err.get("retry_after_ms"),
    )
    delay = compute_retry_delay_seconds(retries, classified)
    sleep_seconds(delay)
    model_id = state.get("selected_model", "gemini-4-hydrogen")
    info = get_model_info(model_id)
    if info:
        provider_health.record_retry(model_id, info["provider"])
    events = list(state.get("stage_events", []))
    events.append({"stage": "Retry Backoff", "status": "retried", "detail": f"Attempt #{retries + 1} after {delay}s"})
    return {"provider_retry_count": retries + 1, "execution_error": None, "stage_events": events}


def fallback_routing_node(state: InfinityGraphState) -> dict[str, Any]:
    current_id = state.get("selected_model", "gemini-4-hydrogen")
    info = get_model_info(current_id) or {"id": current_id, "provider": "gemini"}
    err = state.get("execution_error") or {}
    excluded = list(state.get("excluded_providers", []))
    if err.get("skip_same_provider") and info["provider"] not in excluded:
        excluded.append(info["provider"])

    next_model = select_next_fallback_model(
        failed_model=info,
        skip_same_provider=bool(err.get("skip_same_provider", False)),
        required_modalities=state.get("required_modalities") or ["text"],  # type: ignore[arg-type]
        attempted_model_ids=state.get("attempted_models", []),
        excluded_providers=excluded,
    )
    events = list(state.get("stage_events", []))
    if not next_model:
        events.append({"stage": "Fallback Routing", "status": "failed", "detail": "No compatible fallback models available"})
        return {"excluded_providers": excluded, "stage_events": events}

    provider_health.record_fallback(current_id, info["provider"])
    events.append({"stage": "Fallback Routing", "status": "retried", "detail": f"Switching {current_id} -> {next_model['id']}"})
    return {
        "selected_model": next_model["id"],
        "excluded_providers": excluded,
        "failover_used": True,
        "provider_retry_count": 0,
        "execution_error": None,
        "stage_events": events,
    }


def route_after_fallback(state: InfinityGraphState) -> str:
    if state.get("execution_error") is None:
        return "model_execution_node"
    return "finalize_response_node"


def response_validation_node(state: InfinityGraphState) -> dict[str, Any]:
    res = validate_response(state.get("final_response", ""))
    passed = res["passed"]
    events = list(state.get("stage_events", []))
    events.append({
        "stage": "Response Validation",
        "status": "completed" if passed else "retried",
        "detail": res["notes"],
    })
    return {
        "validation_result": res,
        "retry_count": state.get("retry_count", 0) + (0 if passed else 1),
        "stage_events": events,
    }


def finalize_response_node(state: InfinityGraphState) -> dict[str, Any]:
    events = list(state.get("stage_events", []))
    events.append({"stage": "Finalize Response", "status": "completed", "detail": "Graph execution finalized."})
    return {"stage_events": events}


def route_to_agent(state: InfinityGraphState) -> str:
    mapping = {
        "research": "research_agent",
        "coding": "coding_agent",
        "data_analysis": "data_analysis_agent",
        "document": "document_agent",
        "multimodal": "multimodal_agent",
        "multi_agent": "workflow_agent",
    }
    return mapping.get(state["detected_intent"], "conversational_agent")


def build_infinity_graph():
    builder = StateGraph(InfinityGraphState)
    builder.add_node("input_processing_node", input_processing_node)
    builder.add_node("intent_detection_node", intent_detection_node)
    builder.add_node("model_selection_node", model_selection_node)
    builder.add_node("provider_health_node", provider_health_node)
    builder.add_node("model_execution_node", model_execution_node)
    builder.add_node("error_classification_node", error_classification_node)
    builder.add_node("retry_node", retry_node)
    builder.add_node("fallback_routing_node", fallback_routing_node)
    builder.add_node("response_validation_node", response_validation_node)
    builder.add_node("finalize_response_node", finalize_response_node)

    builder.add_edge(START, "input_processing_node")
    builder.add_edge("input_processing_node", "intent_detection_node")
    builder.add_edge("intent_detection_node", "model_selection_node")
    builder.add_edge("model_selection_node", "provider_health_node")
    builder.add_conditional_edges(
        "provider_health_node",
        route_after_provider_health,
        {"model_execution_node": "model_execution_node", "fallback_routing_node": "fallback_routing_node"},
    )
    builder.add_conditional_edges(
        "model_execution_node",
        route_after_execution,
        {"error_classification_node": "error_classification_node", "response_validation_node": "response_validation_node"},
    )
    builder.add_conditional_edges(
        "error_classification_node",
        route_after_error_classification,
        {
            "retry_node": "retry_node",
            "fallback_routing_node": "fallback_routing_node",
            "finalize_response_node": "finalize_response_node",
        },
    )
    builder.add_edge("retry_node", "model_execution_node")
    builder.add_conditional_edges(
        "fallback_routing_node",
        route_after_fallback,
        {"model_execution_node": "model_execution_node", "finalize_response_node": "finalize_response_node"},
    )
    builder.add_edge("response_validation_node", "finalize_response_node")
    builder.add_edge("finalize_response_node", END)
    return builder.compile(checkpointer=MemorySaver())

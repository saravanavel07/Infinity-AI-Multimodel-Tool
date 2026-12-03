from typing import Any, Literal, Optional, TypedDict


IntentType = Literal[
    "conversational",
    "research",
    "coding",
    "data_analysis",
    "document",
    "multimodal",
    "multi_agent",
]


class InfinityGraphState(TypedDict):
    user_query: str
    conversation_id: str
    user_id: str
    conversation_history: list[dict[str, str]]
    uploaded_context: str
    required_modalities: list[str]
    detected_intent: IntentType
    selected_model: str
    attempted_models: list[str]
    excluded_providers: list[str]
    failover_used: bool
    response_mode: Literal["concise", "detailed"]
    retrieved_documents: list[dict[str, Any]]
    execution_plan: list[str]
    tool_results: list[str]
    agent_used: str
    execution_error: Optional[dict[str, Any]]
    validation_result: dict[str, Any]
    retry_count: int
    provider_retry_count: int
    final_response: str
    citations: list[dict[str, str]]
    stage_events: list[dict[str, Any]]

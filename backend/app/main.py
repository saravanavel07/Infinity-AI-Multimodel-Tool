from datetime import datetime, timezone
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .config import get_settings
from .ai.models.registry import get_registered_models
from .ai.graph.workflow import build_infinity_graph
from .ai.reliability.circuit_breaker import circuit_breaker
from .ai.reliability.error_classifier import classify_provider_error
from .ai.reliability.provider_health import provider_health
from .ai.streaming.stream_manager import stream_manager

settings = get_settings()
graph = build_infinity_graph()

app = FastAPI(title="INFINITY AI Backend", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


class ChatRequest(BaseModel):
    conversation_id: str
    user_id: str
    query: str
    model: str = "gemini-4-hydrogen"
    response_mode: str = "detailed"
    uploaded_context: str = ""
    required_modalities: list[str] = ["text"]


@app.get("/api/health")
def health():
    return {"status": "ok", "service": settings.app_name}


@app.get("/api/health/providers")
def health_providers():
    return {
        "models": get_registered_models(),
        "observedHealth": provider_health.list_all(circuit_breaker.get_state),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/api/models")
def models():
    return {"models": get_registered_models()}


@app.post("/api/chat")
def chat(req: ChatRequest):
    if not req.query.strip():
        raise HTTPException(status_code=400, detail="Query cannot be empty.")

    try:
        request_id = stream_manager.acquire_slot(req.user_id, req.conversation_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    try:
        result = graph.invoke(
            {
                "user_query": req.query,
                "conversation_id": req.conversation_id,
                "user_id": req.user_id,
                "conversation_history": [],
                "uploaded_context": req.uploaded_context,
                "required_modalities": req.required_modalities or ["text"],
                "detected_intent": "conversational",
                "selected_model": req.model,
                "attempted_models": [],
                "excluded_providers": [],
                "failover_used": False,
                "response_mode": "concise" if req.response_mode == "concise" else "detailed",
                "retrieved_documents": [],
                "execution_plan": [],
                "tool_results": [],
                "agent_used": "Conversational Engine",
                "execution_error": None,
                "validation_result": {"passed": True},
                "retry_count": 0,
                "provider_retry_count": 0,
                "final_response": "",
                "citations": [],
                "stage_events": [],
            },
            config={"configurable": {"thread_id": f"{req.user_id}:{req.conversation_id}"}},
        )

        exec_err = result.get("execution_error")
        if exec_err:
            status = int(exec_err.get("http_status", 503))
            raise HTTPException(status_code=status, detail=exec_err.get("user_message", "AI services are temporarily unavailable."))

        return {
            "requestId": request_id,
            "response": result["final_response"],
            "model": result["selected_model"],
            "failoverUsed": result.get("failover_used", False),
            "intent": result["detected_intent"],
            "agent": result["agent_used"],
            "stages": result["stage_events"],
        }
    except HTTPException:
        raise
    except Exception as exc:
        classified = classify_provider_error(exc)
        raise HTTPException(status_code=classified.http_status, detail=classified.user_message) from exc
    finally:
        stream_manager.release_slot(req.user_id, req.conversation_id, request_id)

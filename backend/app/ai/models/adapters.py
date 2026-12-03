import os
from typing import Any
from langchain_core.language_models.chat_models import BaseChatModel

from .capabilities import InputModality
from .registry import get_model_info


def assert_supports_modalities(model: dict[str, Any], required_modalities: list[InputModality]) -> None:
    supported = set(model.get("inputModalities", []))
    missing = [m for m in required_modalities if m not in supported]
    if missing:
        raise ValueError(
            f"Unsupported modality: model '{model['id']}' does not support {', '.join(missing)}."
        )


def build_chat_model(model_id: str, timeout_seconds: float = 45.0) -> BaseChatModel:
    if model_id.startswith("gemini"):
        from langchain_google_genai import ChatGoogleGenerativeAI

        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            raise PermissionError("401 Authentication failure: GEMINI_API_KEY is not configured.")
        return ChatGoogleGenerativeAI(
            model=model_id,
            google_api_key=api_key,
            timeout=timeout_seconds,
            max_retries=0,
        )

    if "/" in model_id:
        from langchain_huggingface import ChatHuggingFace, HuggingFaceEndpoint

        token = os.getenv("HUGGINGFACE_API_KEY")
        if not token:
            raise PermissionError("401 Authentication failure: HUGGINGFACE_API_KEY is not configured.")
        llm = HuggingFaceEndpoint(
            repo_id=model_id,
            huggingfacehub_api_token=token,
            timeout=int(timeout_seconds),
        )
        return ChatHuggingFace(llm=llm)

    if model_id.startswith("gpt-"):
        from langchain_openai import ChatOpenAI

        api_key = os.getenv("OPENAI_API_KEY")
        if not api_key:
            raise PermissionError("401 Authentication failure: OPENAI_API_KEY is not configured.")
        return ChatOpenAI(model=model_id, api_key=api_key, timeout=timeout_seconds, max_retries=0)

    if model_id.startswith("claude-"):
        from langchain_anthropic import ChatAnthropic

        api_key = os.getenv("ANTHROPIC_API_KEY")
        if not api_key:
            raise PermissionError("401 Authentication failure: ANTHROPIC_API_KEY is not configured.")
        return ChatAnthropic(model=model_id, api_key=api_key, timeout=timeout_seconds, max_retries=0)

    raise ValueError(f"404 Invalid model '{model_id}': provider not configured.")


def invoke_model_single_attempt(
    model_id: str,
    prompt: str,
    required_modalities: list[InputModality] | None = None,
) -> str:
    info = get_model_info(model_id)
    if not info:
        raise ValueError(f"404 Unknown model '{model_id}'.")
    if info["status"] == "unconfigured":
        raise PermissionError(f"401 Model '{model_id}' is unconfigured: {info['statusReason']}")
    if required_modalities:
        assert_supports_modalities(info, required_modalities)

    timeout_seconds = max(5.0, float(info.get("timeoutMs", 45000)) / 1000.0)
    llm = build_chat_model(model_id, timeout_seconds=timeout_seconds)
    response = llm.invoke(prompt)
    return response.content if isinstance(response.content, str) else str(response.content)

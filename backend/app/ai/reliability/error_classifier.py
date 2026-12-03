from dataclasses import dataclass
from typing import Literal, Optional
import re

ErrorCategory = Literal[
    "invalid_request",
    "auth_error",
    "permission_error",
    "model_not_found",
    "timeout",
    "rate_limit",
    "server_error",
    "transient_overload",
    "unsupported_modality",
    "cancelled",
    "unknown",
]


@dataclass
class ClassifiedError:
    category: ErrorCategory
    http_status: int
    retryable: bool
    fallback_eligible: bool
    skip_same_provider: bool
    user_message: str
    internal_detail: str
    retry_after_ms: Optional[int] = None


def _extract_http_status(exc: Exception) -> Optional[int]:
    for attr in ("status_code", "status", "code"):
        val = getattr(exc, attr, None)
        if isinstance(val, int) and 400 <= val < 600:
            return val
    match = re.search(r"\b(400|401|403|404|408|429|500|502|503|504)\b", str(exc))
    if match:
        return int(match.group(1))
    return None


def classify_provider_error(exc: Exception) -> ClassifiedError:
    raw = str(exc)
    lower = raw.lower()
    status = _extract_http_status(exc)

    if "abort" in lower or "cancelled" in lower or "canceled" in lower:
        return ClassifiedError("cancelled", 499, False, False, False, "Request cancelled.", raw)

    if "unsupported modality" in lower:
        return ClassifiedError("unsupported_modality", 400, False, True, False, "The selected model does not support the attached input modality.", raw)

    if status == 400 or "invalid request" in lower or "bad request" in lower:
        return ClassifiedError("invalid_request", 400, False, False, False, "The request could not be processed due to invalid input parameters.", raw)

    if status == 401 or "api key" in lower or "unauthorized" in lower or "authentication" in lower:
        return ClassifiedError("auth_error", 401, False, True, True, "Provider authentication failed. Checking available fallback providers...", raw)

    if status == 403 or "permission" in lower or "forbidden" in lower:
        return ClassifiedError("permission_error", 403, False, True, True, "Provider access permission denied. Checking available fallback providers...", raw)

    if status == 404 or "model not found" in lower or "unknown model" in lower:
        return ClassifiedError("model_not_found", 404, False, True, False, "The selected model endpoint is unavailable. Switching to a compatible alternative...", raw)

    if status == 408 or status == 504 or "timeout" in lower or "timed out" in lower:
        return ClassifiedError("timeout", status or 408, True, True, False, "The AI model timed out while responding. Retrying automatically...", raw)

    if status == 429 or "rate limit" in lower or "quota" in lower or "resource_exhausted" in lower:
        return ClassifiedError("rate_limit", 429, True, True, False, "The AI provider is rate-limited right now. Retrying or routing to an alternative model...", raw)

    if status == 503 or "high demand" in lower or "service unavailable" in lower or "overloaded" in lower:
        return ClassifiedError("transient_overload", 503, True, True, False, "This AI model is temporarily experiencing high demand. Switching to an available alternative...", raw)

    if status in (500, 502) or "internal server error" in lower or "bad gateway" in lower:
        return ClassifiedError("server_error", status or 500, True, True, False, "The AI provider encountered a temporary server issue. Retrying...", raw)

    return ClassifiedError("unknown", status or 500, True, True, False, "An unexpected error occurred while contacting the AI provider.", raw)

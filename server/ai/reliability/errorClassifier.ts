export type ErrorCategory =
  | 'transient_overload'
  | 'rate_limit'
  | 'timeout'
  | 'server_error'
  | 'auth_error'
  | 'permission_error'
  | 'invalid_request'
  | 'model_not_found'
  | 'unsupported_modality'
  | 'cancelled'
  | 'unknown';

export interface ClassifiedError {
  category: ErrorCategory;
  httpStatus: number;
  retryable: boolean;
  fallbackEligible: boolean;
  skipSameProvider: boolean;
  retryAfterMs?: number;
  userMessage: string;
  internalDetail: string;
}

function extractHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const anyErr = err as Record<string, unknown>;
  if (typeof anyErr.status === 'number') return anyErr.status;
  if (typeof anyErr.statusCode === 'number') return anyErr.statusCode;
  if (typeof anyErr.code === 'number' && anyErr.code >= 400 && anyErr.code <= 599) return anyErr.code;
  const msg = typeof anyErr.message === 'string' ? anyErr.message : '';
  const match = msg.match(/\b(400|401|403|404|408|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

function extractRetryAfterMs(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const anyErr = err as Record<string, unknown>;
  if (typeof anyErr.retryAfterMs === 'number' && anyErr.retryAfterMs > 0) {
    return anyErr.retryAfterMs;
  }
  const headers = anyErr.headers as Record<string, unknown> | undefined;
  const raw = headers?.['retry-after'] ?? headers?.['Retry-After'] ?? anyErr.retryAfter;
  if (typeof raw === 'string' || typeof raw === 'number') {
    const secs = Number(raw);
    if (!Number.isNaN(secs) && secs > 0) return secs * 1000;
  }
  return undefined;
}

export function classifyProviderError(err: unknown): ClassifiedError {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Unknown provider error');
  const lower = rawMessage.toLowerCase();
  const status = extractHttpStatus(err);
  const retryAfterMs = extractRetryAfterMs(err);

  if ((err instanceof Error && err.name === 'AbortError') || lower.includes('cancelled by client')) {
    return {
      category: 'cancelled',
      httpStatus: 499,
      retryable: false,
      fallbackEligible: false,
      skipSameProvider: false,
      userMessage: 'Generation was stopped.',
      internalDetail: 'Request aborted by client',
    };
  }

  if (lower.includes('unsupported modality') || lower.includes('does not support')) {
    return {
      category: 'unsupported_modality',
      httpStatus: 400,
      retryable: false,
      fallbackEligible: false,
      skipSameProvider: false,
      userMessage: 'The selected model does not support the attached input modality.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  if (
    status === 408 ||
    status === 504 ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset')
  ) {
    return {
      category: 'timeout',
      httpStatus: status === 504 ? 504 : 408,
      retryable: true,
      fallbackEligible: true,
      skipSameProvider: false,
      retryAfterMs,
      userMessage: 'The AI provider timed out while processing this request.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  if (status === 429 || lower.includes('rate limit') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    const quotaExhausted =
      lower.includes('exceeded your current quota') ||
      lower.includes('check your plan and billing') ||
      lower.includes('billing details');
    return {
      category: 'rate_limit',
      httpStatus: 429,
      retryable: !quotaExhausted,
      fallbackEligible: true,
      skipSameProvider: false,
      retryAfterMs,
      userMessage: quotaExhausted
        ? 'The selected model API quota has been exceeded. Switching to an available alternative or verify your API plan and billing details.'
        : 'The selected AI provider is currently rate-limited.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  if (
    status === 503 ||
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      category: 'transient_overload',
      httpStatus: 503,
      retryable: true,
      fallbackEligible: true,
      skipSameProvider: false,
      retryAfterMs,
      userMessage: 'The selected AI model is experiencing high demand.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  if (status === 500 || status === 502) {
    return {
      category: 'server_error',
      httpStatus: status,
      retryable: true,
      fallbackEligible: true,
      skipSameProvider: false,
      retryAfterMs,
      userMessage: 'The AI provider returned a temporary server error.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  if (
    status === 401 ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthorized') ||
    lower.includes('not configured')
  ) {
    return {
      category: 'auth_error',
      httpStatus: 401,
      retryable: false,
      fallbackEligible: true,
      skipSameProvider: true,
      userMessage: 'Provider authentication failed. Verify server credentials.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  if (status === 403 || lower.includes('permission_denied') || lower.includes('forbidden')) {
    return {
      category: 'permission_error',
      httpStatus: 403,
      retryable: false,
      fallbackEligible: true,
      skipSameProvider: true,
      userMessage: 'Provider access was denied for the configured credential.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  if (status === 404 || lower.includes('not_found') || lower.includes('unknown model')) {
    return {
      category: 'model_not_found',
      httpStatus: 404,
      retryable: false,
      fallbackEligible: true,
      skipSameProvider: false,
      userMessage: 'The requested model identifier or endpoint was not found.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  if (status === 400 || lower.includes('invalid_argument') || lower.includes('bad request')) {
    return {
      category: 'invalid_request',
      httpStatus: 400,
      retryable: false,
      fallbackEligible: false,
      skipSameProvider: false,
      userMessage: 'The request could not be processed due to invalid input parameters.',
      internalDetail: rawMessage.slice(0, 300),
    };
  }

  return {
    category: 'unknown',
    httpStatus: status || 500,
    retryable: true,
    fallbackEligible: true,
    skipSameProvider: false,
    userMessage: 'An unexpected AI service error occurred.',
    internalDetail: rawMessage.slice(0, 300),
  };
}

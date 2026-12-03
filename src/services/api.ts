import type {
  AnalyticsResponse,
  ApprovalItem,
  AuthStatus,
  AuthUser,
  ChartDataSpec,
  CitationItem,
  ConversationDetail,
  ConversationSummary,
  MemoryItem,
  ModalityAvailability,
  RegisteredModel,
  StageEvent,
  UploadedFileItem,
} from '../types/infinity';

// In-memory session token only (never persisted in localStorage/sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const infinityApi = {
  getAuthStatus(): Promise<AuthStatus> {
    return apiFetch('/api/auth/status');
  },

  async startWorkspaceSession(name?: string): Promise<AuthUser> {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/workspace-session', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    setAuthToken(res.token);
    return res.user;
  },

  async login(email: string, password: string): Promise<AuthUser> {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    return res.user;
  },

  async register(name: string, email: string, password: string): Promise<AuthUser> {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
    setAuthToken(res.token);
    return res.user;
  },

  async claimAdmin(email: string, password: string): Promise<AuthUser> {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    return res.user;
  },

  getModels(): Promise<{
    models: RegisteredModel[];
    modalities: ModalityAvailability;
    qdrantConfigured: boolean;
  }> {
    return apiFetch('/api/models');
  },

  listConversations(): Promise<{ conversations: ConversationSummary[] }> {
    return apiFetch('/api/conversations');
  },

  createConversation(payload?: {
    title?: string;
    model?: string;
    responseMode?: 'concise' | 'detailed';
  }): Promise<{ conversation: ConversationDetail }> {
    return apiFetch('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  getConversation(id: string): Promise<{ conversation: ConversationDetail }> {
    return apiFetch(`/api/conversations/${encodeURIComponent(id)}`);
  },

  deleteConversation(id: string): Promise<{ deleted: boolean }> {
    return apiFetch(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  listFiles(): Promise<{ files: UploadedFileItem[] }> {
    return apiFetch('/api/files');
  },

  uploadFile(file: File, indexMemory = false): Promise<{ file: UploadedFileItem }> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('indexMemory', String(indexMemory));
    return apiFetch('/api/files/upload', {
      method: 'POST',
      body: formData,
    });
  },

  deleteFile(id: string): Promise<{ deleted: boolean }> {
    return apiFetch(`/api/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  transcribeAudioBlob(blob: Blob): Promise<{ transcript: string }> {
    const formData = new FormData();
    formData.append('audio', blob, 'recording.webm');
    return apiFetch('/api/audio/transcribe', {
      method: 'POST',
      body: formData,
    });
  },

  synthesizeSpeech(text: string, voice = 'Kore'): Promise<{ audioBase64: string; mimeType: string }> {
    return apiFetch('/api/audio/tts', {
      method: 'POST',
      body: JSON.stringify({ text, voice }),
    });
  },

  listMemories(): Promise<{ memories: MemoryItem[] }> {
    return apiFetch('/api/memory');
  },

  createMemory(payload: {
    title: string;
    content: string;
    scope: 'short_term' | 'long_term';
    tags: string[];
  }): Promise<{ memory: MemoryItem }> {
    return apiFetch('/api/memory', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  searchMemories(query: string): Promise<{ results: Array<{ score: number; memory: MemoryItem }> }> {
    return apiFetch('/api/memory/search', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
  },

  deleteMemory(id: string): Promise<{ deleted: boolean }> {
    return apiFetch(`/api/memory/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  clearMemories(scope?: 'short_term' | 'long_term'): Promise<{ removed: number }> {
    const qs = scope ? `?scope=${scope}` : '';
    return apiFetch(`/api/memory${qs}`, { method: 'DELETE' });
  },

  runSandboxJs(code: string): Promise<{
    success: boolean;
    output: string;
    logs: string[];
    durationMs: number;
    error?: string;
  }> {
    return apiFetch('/api/agents/sandbox', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  compareModels(prompt: string, modelIds: string[]): Promise<{
    comparisons: Array<{
      modelId: string;
      status: 'ok' | 'error';
      latencyMs: number;
      text: string;
      charCount: number;
      error?: string;
    }>;
  }> {
    return apiFetch('/api/agents/compare', {
      method: 'POST',
      body: JSON.stringify({ prompt, modelIds }),
    });
  },

  listApprovals(): Promise<{ approvals: ApprovalItem[] }> {
    return apiFetch('/api/approvals');
  },

  createApproval(actionType: string, description: string): Promise<{ approval: ApprovalItem }> {
    return apiFetch('/api/approvals', {
      method: 'POST',
      body: JSON.stringify({ actionType, description }),
    });
  },

  decideApproval(id: string, decision: 'approved' | 'rejected'): Promise<{ status: string }> {
    return apiFetch(`/api/approvals/${encodeURIComponent(id)}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
  },

  getAnalytics(): Promise<AnalyticsResponse> {
    return apiFetch('/api/analytics');
  },

  runEvaluation(query: string, model?: string): Promise<{
    evaluation: AnalyticsResponse['recentEvaluations'][0];
    responsePreview: string;
    stages: StageEvent[];
  }> {
    return apiFetch('/api/evaluate', {
      method: 'POST',
      body: JSON.stringify({ query, model }),
    });
  },

  getProviderHealth(): Promise<{
    models: RegisteredModel[];
    observedHealth: Array<{
      modelId: string;
      provider: string;
      totalRequests: number;
      successCount: number;
      failureCount: number;
      timeoutCount: number;
      retryCount: number;
      fallbackCount: number;
      successRate: number;
      avgLatencyMs: number;
      lastHttpStatus: number | null;
      lastErrorCategory: string | null;
      lastSuccessAt: string | null;
      circuitState: string;
      observedStatus: 'healthy' | 'degraded' | 'unavailable';
    }>;
    timestamp: string;
  }> {
    return apiFetch('/api/health/providers');
  },

  async streamChat(
    payload: {
      conversationId?: string;
      message: string;
      fileIds?: string[];
      model?: string;
      responseMode?: 'concise' | 'detailed';
      useSearch?: boolean;
      forcedAgent?: string;
      editMessageId?: string;
    },
    handlers: {
      onInit?: (data: { conversationId: string; userMessageId: string; requestId?: string }) => void;
      onStage?: (stage: StageEvent) => void;
      onFailover?: (info: { fromModel: string; toModel: string; reason: string }) => void;
      onToken?: (text: string) => void;
      onInterrupted?: (data: {
        conversationId: string;
        assistantMessageId: string;
        partialPreserved: boolean;
        model: string;
        message: string;
        httpStatus?: number;
      }) => void;
      onComplete?: (data: {
        conversationId: string;
        assistantMessageId: string;
        requestId?: string;
        model: string;
        failoverUsed?: boolean;
        attemptedModels?: string[];
        intent: string;
        agentUsed: string;
        citations: CitationItem[];
        chartData?: ChartDataSpec;
        validation: { passed: boolean; groundedness: string; notes: string };
        executionSummary: StageEvent[];
        latencyMs: number;
      }) => void;
      onError?: (message: string, meta?: { httpStatus?: number; category?: string; retryable?: boolean }) => void;
    },
    signal?: AbortSignal,
  ): Promise<void> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    const response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    });

    if (!response.ok || !response.body) {
      const errJson = await response.json().catch(() => ({}));
      throw new Error((errJson as { error?: string }).error || `Stream failed (${response.status})`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = 'message';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        if (!line) {
          currentEvent = 'message';
          continue;
        }
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          const rawJson = line.slice(5).trim();
          try {
            const parsed = JSON.parse(rawJson);
            if (currentEvent === 'init') handlers.onInit?.(parsed);
            else if (currentEvent === 'stage') handlers.onStage?.(parsed);
            else if (currentEvent === 'failover') handlers.onFailover?.(parsed);
            else if (currentEvent === 'token') handlers.onToken?.(parsed.text || '');
            else if (currentEvent === 'interrupted') handlers.onInterrupted?.(parsed);
            else if (currentEvent === 'complete') handlers.onComplete?.(parsed);
            else if (currentEvent === 'error') {
              handlers.onError?.(parsed.error || 'AI services are temporarily unavailable.', {
                httpStatus: parsed.httpStatus,
                category: parsed.category,
                retryable: parsed.retryable,
              });
            }
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }
    }
  },
};

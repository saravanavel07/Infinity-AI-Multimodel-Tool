export interface AuthUser {
  userId: string;
  email: string;
  name: string;
  role: 'admin' | 'member' | 'guest';
}

export interface AuthStatus {
  authenticated: boolean;
  user: AuthUser | null;
  adminConfigured: boolean;
  requiresFirstRunClaim: boolean;
}

export interface RegisteredModel {
  id: string;
  label: string;
  provider: 'gemini' | 'openai' | 'anthropic' | 'huggingface' | 'ollama' | 'general';
  role: string;
  capabilities: string[];
  contextWindow: string;
  status: 'available' | 'degraded' | 'circuit_open' | 'unconfigured';
  statusReason: string;
  isDefault?: boolean;
  health?: {
    successRate: number;
    avgLatencyMs: number;
    failureCount: number;
    retryCount: number;
    fallbackCount: number;
    circuitState: string;
    lastHttpStatus: number | null;
  };
}

export interface ModalityAvailability {
  text: boolean;
  vision: boolean;
  pdf: boolean;
  audioTranscription: boolean;
  textToSpeech: boolean;
  videoUnderstanding: boolean;
  codeSandbox: boolean;
  csvAnalytics: boolean;
  vectorMemory: boolean;
  webGrounding: boolean;
}

export interface StageEvent {
  stage: string;
  status: 'completed' | 'skipped' | 'retried' | 'awaiting_approval' | 'failed';
  detail: string;
  durationMs?: number;
}

export interface CitationItem {
  title: string;
  uri?: string;
  snippet?: string;
  sourceType: 'web' | 'memory' | 'document';
}

export interface ChartDataSpec {
  title: string;
  type: 'bar' | 'line';
  labels: string[];
  values: number[];
  unit?: string;
}

export interface ChatAttachment {
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  model?: string;
  intent?: string;
  agentUsed?: string;
  attachments?: ChatAttachment[];
  citations?: CitationItem[];
  executionSummary?: StageEvent[];
  validation?: {
    passed: boolean;
    groundedness: string;
    notes: string;
  };
  chartData?: ChartDataSpec;
}

export interface ConversationSummary {
  id: string;
  title: string;
  model: string;
  responseMode: 'concise' | 'detailed';
  messageCount: number;
  lastCheckpointStage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationDetail {
  id: string;
  userId: string;
  title: string;
  model: string;
  responseMode: 'concise' | 'detailed';
  messages: ChatMessage[];
  lastCheckpointStage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UploadedFileItem {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  extractedText?: string;
  csvStats?: {
    rowCount: number;
    columnCount: number;
    columns: Array<{
      name: string;
      type: 'numeric' | 'categorical';
      min?: number;
      max?: number;
      mean?: number;
      missing: number;
      topValues?: Array<{ label: string; count: number }>;
    }>;
    chartSuggestion?: ChartDataSpec;
  };
  uploadedAt: string;
}

export interface MemoryItem {
  id: string;
  scope: 'short_term' | 'long_term';
  title: string;
  content: string;
  tags: string[];
  sourceFile?: string;
  createdAt: string;
}

export interface ApprovalItem {
  id: string;
  conversationId: string;
  actionType: string;
  description: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface EvaluationItem {
  id: string;
  query: string;
  model: string;
  intent: string;
  agentUsed: string;
  latencyMs: number;
  validationPassed: boolean;
  groundedness: string;
  toolSuccess: boolean;
  createdAt: string;
}

export interface AnalyticsResponse {
  summary: {
    conversations: number;
    messages: number;
    memories: number;
    files: number;
    evaluationsCount: number;
    avgLatencyMs: number;
    validationPassRate: number;
  };
  intentCounts: Record<string, number>;
  agentCounts: Record<string, number>;
  recentEvaluations: EvaluationItem[];
  auditLogs: Array<{
    id: string;
    action: string;
    resource: string;
    status: string;
    timestamp: string;
  }>;
}

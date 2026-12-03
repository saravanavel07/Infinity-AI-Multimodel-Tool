import { getProviderAvailability } from '../../config.ts';
import type { CostTier, InputModality, OutputModality } from './capabilities.ts';
import { providerHealth } from '../reliability/providerHealth.ts';
import { circuitBreaker } from '../reliability/circuitBreaker.ts';

export type ModelProvider = 'gemini' | 'openai' | 'anthropic' | 'huggingface' | 'ollama' | 'general';

export type ModelCapability =
  | 'text'
  | 'vision'
  | 'pdf'
  | 'audio_in'
  | 'audio_out'
  | 'video'
  | 'code'
  | 'reasoning'
  | 'embeddings'
  | 'search_grounding';

export type AvailabilityStatus = 'available' | 'degraded' | 'circuit_open' | 'unconfigured';

export interface RegisteredModel {
  id: string;
  label: string;
  provider: ModelProvider;
  role: string;
  apiEndpoint: string;
  authEnvVar: string;
  timeoutMs: number;
  priority: number;
  fallbackPriority: number;
  costTier: CostTier;
  maxContextTokens: number;
  inputModalities: InputModality[];
  outputModalities: OutputModality[];
  capabilities: ModelCapability[];
  contextWindow: string;
  status: AvailabilityStatus;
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

const DEFAULT_TIMEOUT_MS = Number(process.env.AI_REQUEST_TIMEOUT_MS || 28_000);

export function getRegisteredModels(): RegisteredModel[] {
  const avail = getProviderAvailability();

  const definitions: Array<Omit<RegisteredModel, 'status' | 'statusReason' | 'health'> & { configured: boolean; unconfiguredReason: string }> = [
    {
      id: 'gemini-3.1-flash-lite',
      label: 'Gemini Flash Lite (General)',
      provider: 'gemini',
      role: 'Fast General-Purpose Multimodal & Coding Engine',
      apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite',
      authEnvVar: 'GEMINI_API_KEY',
      timeoutMs: 20_000,
      priority: 1,
      fallbackPriority: 10,
      costTier: 'low',
      maxContextTokens: 1_000_000,
      inputModalities: ['text', 'image', 'pdf', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'code', 'vision', 'pdf'],
      contextWindow: '1M tokens',
      configured: avail.gemini,
      unconfiguredReason: 'Set GEMINI_API_KEY in server secrets',
      isDefault: true,
    },
    {
      id: 'gemini-4-hydrogen',
      label: 'Gemini 4 Flash',
      provider: 'gemini',
      role: 'Deep Multimodal & Agent Orchestration',
      apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen',
      authEnvVar: 'GEMINI_API_KEY',
      timeoutMs: 18_000,
      priority: 2,
      fallbackPriority: 20,
      costTier: 'standard',
      maxContextTokens: 1_000_000,
      inputModalities: ['text', 'image', 'pdf', 'audio', 'video', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'vision', 'pdf', 'audio_in', 'video', 'code', 'reasoning', 'search_grounding'],
      contextWindow: '1M tokens',
      configured: avail.gemini,
      unconfiguredReason: 'Set GEMINI_API_KEY in server secrets',
    },
    {
      id: 'gpt-4o',
      label: 'OpenAI GPT-4o (Secondary Adapter)',
      provider: 'openai',
      role: 'Cross-Provider Cloud Reasoning & Vision Fallback',
      apiEndpoint: 'https://api.openai.com/v1/chat/completions',
      authEnvVar: 'OPENAI_API_KEY',
      timeoutMs: DEFAULT_TIMEOUT_MS,
      priority: 3,
      fallbackPriority: 15,
      costTier: 'high',
      maxContextTokens: 128_000,
      inputModalities: ['text', 'image', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'vision', 'code', 'reasoning'],
      contextWindow: '128K tokens',
      configured: avail.openai,
      unconfiguredReason: 'Requires server OPENAI_API_KEY',
    },
    {
      id: 'claude-sonnet-4-20250514',
      label: 'Anthropic Claude Sonnet 4 (Secondary Adapter)',
      provider: 'anthropic',
      role: 'Cross-Provider Coding & Analysis Fallback',
      apiEndpoint: 'https://api.anthropic.com/v1/messages',
      authEnvVar: 'ANTHROPIC_API_KEY',
      timeoutMs: DEFAULT_TIMEOUT_MS,
      priority: 4,
      fallbackPriority: 18,
      costTier: 'high',
      maxContextTokens: 200_000,
      inputModalities: ['text', 'image', 'pdf', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'vision', 'pdf', 'code', 'reasoning'],
      contextWindow: '200K tokens',
      configured: avail.anthropic,
      unconfiguredReason: 'Requires server ANTHROPIC_API_KEY',
    },
    {
      id: 'Qwen/Qwen2.5-72B-Instruct',
      label: 'Hugging Face Qwen 2.5 72B (Adapter)',
      provider: 'huggingface',
      role: 'Open-Source Inference Endpoint',
      apiEndpoint: 'https://api-inference.huggingface.co/models/Qwen/Qwen2.5-72B-Instruct/v1/chat/completions',
      authEnvVar: 'HUGGINGFACE_API_KEY',
      timeoutMs: DEFAULT_TIMEOUT_MS,
      priority: 5,
      fallbackPriority: 30,
      costTier: 'low',
      maxContextTokens: 32_000,
      inputModalities: ['text', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'code', 'reasoning'],
      contextWindow: '32K tokens',
      configured: avail.huggingface,
      unconfiguredReason: 'Requires server HUGGINGFACE_API_KEY',
    },
    {
      id: 'llama3.2',
      label: 'Local Ollama Llama 3.2 (Tertiary Adapter)',
      provider: 'ollama',
      role: 'Private Local Runtime Tertiary Fallback',
      apiEndpoint: `${(process.env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/$/, '')}/api/chat`,
      authEnvVar: 'OLLAMA_BASE_URL',
      timeoutMs: 35_000,
      priority: 6,
      fallbackPriority: 40,
      costTier: 'low',
      maxContextTokens: 128_000,
      inputModalities: ['text', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'code'],
      contextWindow: '128K tokens',
      configured: avail.ollama,
      unconfiguredReason: 'Requires OLLAMA_BASE_URL',
    },
    {
      id: process.env.GENERAL_API_MODEL || 'general-api',
      label: 'General OpenAI-Compatible API',
      provider: 'general',
      role: 'Configurable Cross-Provider General API Fallback',
      apiEndpoint: process.env.GENERAL_API_URL || 'https://openrouter.ai/api/v1/chat/completions',
      authEnvVar: 'GENERAL_API_KEY',
      timeoutMs: DEFAULT_TIMEOUT_MS,
      priority: 7,
      fallbackPriority: 12,
      costTier: 'low',
      maxContextTokens: 128_000,
      inputModalities: ['text', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'code', 'reasoning'],
      contextWindow: '128K tokens',
      configured: avail.generalApi,
      unconfiguredReason: 'Set GENERAL_API_URL and GENERAL_API_KEY',
    },
    {
      id: 'gemini-3.5-transcribe',
      label: 'Gemini Audio Transcribe',
      provider: 'gemini',
      role: 'Speech-to-Text Transcription',
      apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-transcribe',
      authEnvVar: 'GEMINI_API_KEY',
      timeoutMs: 25_000,
      priority: 1,
      fallbackPriority: 99,
      costTier: 'low',
      maxContextTokens: 128_000,
      inputModalities: ['audio', 'text'],
      outputModalities: ['text'],
      capabilities: ['audio_in', 'text'],
      contextWindow: 'Audio stream',
      configured: avail.gemini,
      unconfiguredReason: 'Set GEMINI_API_KEY in server secrets',
    },
    {
      id: 'gemini-3.8-flash-lite-tts',
      label: 'Gemini Flash Lite TTS',
      provider: 'gemini',
      role: 'Neural Text-to-Speech Synthesis',
      apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-lite-tts',
      authEnvVar: 'GEMINI_API_KEY',
      timeoutMs: 25_000,
      priority: 1,
      fallbackPriority: 99,
      costTier: 'low',
      maxContextTokens: 8_000,
      inputModalities: ['text'],
      outputModalities: ['audio'],
      capabilities: ['audio_out'],
      contextWindow: 'Speech synthesis',
      configured: avail.gemini,
      unconfiguredReason: 'Set GEMINI_API_KEY in server secrets',
    },
    {
      id: 'gemini-embedding-2',
      label: 'Gemini Multimodal Embedding',
      provider: 'gemini',
      role: 'Semantic Vector Retrieval (RAG)',
      apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2',
      authEnvVar: 'GEMINI_API_KEY',
      timeoutMs: 15_000,
      priority: 1,
      fallbackPriority: 99,
      costTier: 'low',
      maxContextTokens: 8_000,
      inputModalities: ['text', 'image', 'audio'],
      outputModalities: ['embeddings'],
      capabilities: ['embeddings'],
      contextWindow: 'Multimodal vectors',
      configured: avail.gemini,
      unconfiguredReason: 'Set GEMINI_API_KEY in server secrets',
    },
  ];

  return definitions.map((def) => {
    const { configured, unconfiguredReason, ...rest } = def;
    const circuitKey = `${def.provider}:${def.id}`;
    const cState = circuitBreaker.getState(circuitKey);
    const observed = providerHealth.getRecord(def.id, def.provider);

    let status: AvailabilityStatus = 'unconfigured';
    let statusReason = unconfiguredReason;

    if (configured) {
      if (cState === 'OPEN') {
        status = 'circuit_open';
        statusReason = 'Circuit breaker open after repeated transient failures';
      } else if (cState === 'HALF_OPEN' || observed.observedStatus === 'degraded') {
        status = 'degraded';
        statusReason = observed.lastErrorCategory
          ? `Recovering after ${observed.lastErrorCategory}`
          : 'Half-open recovery probe active';
      } else {
        status = 'available';
        statusReason = observed.totalRequests > 0
          ? `Operational (${observed.successRate}% success)`
          : `Configured via ${def.authEnvVar}`;
      }
    }

    return {
      ...rest,
      status,
      statusReason,
      health: {
        successRate: observed.successRate,
        avgLatencyMs: observed.avgLatencyMs,
        failureCount: observed.failureCount,
        retryCount: observed.retryCount,
        fallbackCount: observed.fallbackCount,
        circuitState: cState,
        lastHttpStatus: observed.lastHttpStatus,
      },
    };
  });
}

export function getModelInfo(modelId: string): RegisteredModel | undefined {
  return getRegisteredModels().find((m) => m.id === modelId);
}

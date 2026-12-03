import fs from 'fs';
import { Annotation, END, MemorySaver, START, StateGraph } from '@langchain/langgraph';
import { Type } from '@google/genai';
import { db } from '../../store.ts';
import { UPLOAD_DIR } from '../../config.ts';
import { resolveSafePath, runSandboxedJavaScript } from '../../core/security.ts';
import { generateWithAdapter, getGeminiClient, type MultimodalPartInput } from '../models/adapters.ts';
import { extractRequiredModalities, type InputModality } from '../models/capabilities.ts';
import { getModelInfo, getRegisteredModels } from '../models/registry.ts';
import { searchUserMemories } from '../memory/vectorStore.ts';
import { formatCsvStatsSummary } from '../tools/workspaceTools.ts';
import { classifyProviderError, type ClassifiedError } from '../reliability/errorClassifier.ts';
import { circuitBreaker } from '../reliability/circuitBreaker.ts';
import { providerHealth } from '../reliability/providerHealth.ts';
import { computeRetryDelayMs, DEFAULT_RETRY_POLICY, sleepWithAbort } from '../reliability/retry.ts';
import { routeCompatibleModels, selectNextFallbackModel } from '../routing/modelRouter.ts';

export type DetectedIntent =
  | 'conversational'
  | 'research'
  | 'coding'
  | 'data_analysis'
  | 'document'
  | 'multimodal'
  | 'multi_agent';

export interface StageEvent {
  stage: string;
  status: 'completed' | 'skipped' | 'retried' | 'awaiting_approval' | 'failed';
  detail: string;
  durationMs: number;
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

export interface ValidationOutcome {
  passed: boolean;
  groundedness: 'grounded' | 'partially_grounded' | 'general_knowledge';
  notes: string;
}

const GraphState = Annotation.Root({
  user_query: Annotation<string>(),
  conversation_id: Annotation<string>(),
  user_id: Annotation<string>(),
  conversation_history: Annotation<Array<{ role: 'user' | 'assistant'; content: string }>>(),
  file_ids: Annotation<string[]>(),
  uploaded_context: Annotation<string>(),
  multimodal_parts: Annotation<MultimodalPartInput[]>(),
  required_modalities: Annotation<InputModality[]>(),
  detected_intent: Annotation<DetectedIntent>(),
  forced_agent: Annotation<string | undefined>(),
  selected_model: Annotation<string>(),
  response_mode: Annotation<'concise' | 'detailed'>(),
  use_search: Annotation<boolean>(),
  retrieved_documents: Annotation<Array<{ title: string; content: string; score: number; sourceType: 'memory' | 'document' }>>(),
  execution_plan: Annotation<string[]>(),
  tool_results: Annotation<string[]>(),
  agent_used: Annotation<string>(),
  provider_healthy: Annotation<boolean>(),
  attempted_models: Annotation<string[]>(),
  excluded_providers: Annotation<string[]>(),
  model_retry_count: Annotation<number>(),
  failover_used: Annotation<boolean>(),
  last_error: Annotation<ClassifiedError | null>(),
  partial_response: Annotation<string>(),
  interrupted_after_partial: Annotation<boolean>(),
  started_at_ms: Annotation<number>(),
  validation_result: Annotation<ValidationOutcome>(),
  retry_count: Annotation<number>(),
  final_response: Annotation<string>(),
  citations: Annotation<CitationItem[]>(),
  chart_data: Annotation<ChartDataSpec | undefined>(),
  stage_events: Annotation<StageEvent[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
});

type InfinityGraphState = typeof GraphState.State;

interface RuntimeHooks {
  onStage?: (event: StageEvent) => void;
  onToken?: (token: string) => void;
  onFailover?: (info: { fromModel: string; toModel: string; reason: string }) => void;
  signal?: AbortSignal;
}

function getHooks(config?: { configurable?: Record<string, unknown> }): RuntimeHooks {
  const cfg = config?.configurable;
  return {
    onStage: typeof cfg?.onStage === 'function' ? (cfg.onStage as (e: StageEvent) => void) : undefined,
    onToken: typeof cfg?.onToken === 'function' ? (cfg.onToken as (t: string) => void) : undefined,
    onFailover: typeof cfg?.onFailover === 'function' ? (cfg.onFailover as (info: { fromModel: string; toModel: string; reason: string }) => void) : undefined,
    signal: cfg?.signal instanceof AbortSignal ? cfg.signal : undefined,
  };
}

function emitStage(
  hooks: RuntimeHooks,
  stage: string,
  status: StageEvent['status'],
  detail: string,
  startMs: number,
): StageEvent {
  const event: StageEvent = {
    stage,
    status,
    detail,
    durationMs: Date.now() - startMs,
  };
  hooks.onStage?.(event);
  return event;
}

// 1. Input Processing Node
async function inputProcessingNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);
  const parts: MultimodalPartInput[] = [];
  const textContextChunks: string[] = [];
  const attachmentMimes: Array<{ mimeType: string }> = [];
  let chartSuggestion: ChartDataSpec | undefined;

  if (state.file_ids && state.file_ids.length > 0) {
    const allFiles = db.getState().files;
    for (const fid of state.file_ids) {
      const rec = allFiles.find((f) => f.id === fid && f.userId === state.user_id);
      if (!rec) continue;
      attachmentMimes.push({ mimeType: rec.mimeType });

      if (rec.csvStats) {
        textContextChunks.push(`File "${rec.originalName}" (CSV Dataset):\n${formatCsvStatsSummary(rec.csvStats)}`);
        if (!chartSuggestion && rec.csvStats.chartSuggestion) {
          chartSuggestion = rec.csvStats.chartSuggestion;
        }
      }

      if (rec.extractedText) {
        textContextChunks.push(`File "${rec.originalName}" (${rec.mimeType}):\n${rec.extractedText.slice(0, 12000)}`);
      }

      const isBinaryMultimodal =
        rec.mimeType.startsWith('image/') ||
        rec.mimeType === 'application/pdf' ||
        rec.mimeType.startsWith('audio/') ||
        rec.mimeType.startsWith('video/');

      if (isBinaryMultimodal) {
        try {
          const safeFilePath = resolveSafePath(UPLOAD_DIR, rec.storedName);
          if (fs.existsSync(safeFilePath)) {
            const buf = fs.readFileSync(safeFilePath);
            parts.push({ mimeType: rec.mimeType, base64Data: buf.toString('base64') });
            textContextChunks.push(`Attached ${rec.mimeType} file: "${rec.originalName}" (${Math.round(rec.size / 1024)} KB)`);
          }
        } catch {
          // Ignore unreadable file safely
        }
      }
    }
  }

  const reqMod = extractRequiredModalities({
    attachments: attachmentMimes,
    useSearch: state.use_search,
  });

  const event = emitStage(
    hooks,
    'Input Processing',
    'completed',
    `Normalized query (${reqMod.inputModalities.join(', ')} modalities).`,
    start,
  );

  return {
    multimodal_parts: parts,
    uploaded_context: textContextChunks.join('\n\n'),
    required_modalities: reqMod.inputModalities,
    chart_data: chartSuggestion,
    stage_events: [event],
  };
}

// 2. Intent Detection Node (with deterministic fallback if classifier is unavailable)
async function intentDetectionNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);

  if (state.forced_agent && state.forced_agent !== 'auto') {
    const mapForced: Record<string, DetectedIntent> = {
      research: 'research',
      coding: 'coding',
      data_analysis: 'data_analysis',
      document: 'document',
      multimodal: 'multimodal',
      workflow: 'multi_agent',
    };
    const forced = mapForced[state.forced_agent] || 'conversational';
    const event = emitStage(hooks, 'Intent Detection', 'completed', `Explicitly routed to ${forced} workspace agent.`, start);
    return { detected_intent: forced, stage_events: [event] };
  }

  const hasBinaryMedia = state.multimodal_parts.some(
    (p) => p.mimeType.startsWith('image/') || p.mimeType.startsWith('audio/') || p.mimeType.startsWith('video/'),
  );
  const hasPdfOrDoc = state.multimodal_parts.some((p) => p.mimeType === 'application/pdf') ||
    state.uploaded_context.includes('File "');
  const hasCsv = state.uploaded_context.includes('(CSV Dataset)');

  let detected: DetectedIntent = 'conversational';
  if (hasCsv) {
    detected = 'data_analysis';
  } else if (hasBinaryMedia) {
    detected = 'multimodal';
  } else if (hasPdfOrDoc) {
    detected = 'document';
  } else {
    const q = state.user_query.toLowerCase();
    if (/\b(code|debug|typescript|python|react|sql|bug|refactor|function|api|script|algorithm)\b/.test(q)) {
      detected = 'coding';
    } else if (/\b(csv|dataset|chart|statistics|average|correlation|excel|metrics|plot)\b/.test(q)) {
      detected = 'data_analysis';
    } else if (/\b(pdf|document|contract|summary|summarize|extract)\b/.test(q)) {
      detected = 'document';
    } else if (/\b(research|compare|analyze|latest|report|sources|citations|paper|study)\b/.test(q)) {
      detected = 'research';
    } else if (/\b(plan|workflow|architecture|roadmap|multi-step|orchestrate)\b/.test(q)) {
      detected = 'multi_agent';
    }
  }

  const retrievedDocs = await searchUserMemories(state.user_id, state.user_query, 4);
  const mappedDocs = retrievedDocs.map((m) => ({
    title: m.record.title,
    content: m.record.content,
    score: Number(m.score.toFixed(3)),
    sourceType: 'memory' as const,
  }));

  const event = emitStage(
    hooks,
    'Intent & Context',
    'completed',
    `Intent: "${detected}" · Retrieved ${mappedDocs.length} memory vector(s).`,
    start,
  );

  return {
    detected_intent: detected,
    retrieved_documents: mappedDocs,
    stage_events: [event],
  };
}

// 3. Model Selection Node (Intelligent Router respecting modalities & priorities)
async function modelSelectionNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);

  const routed = routeCompatibleModels({
    preferredModelId: state.selected_model || 'gemini-3.1-flash-lite',
    requiredModalities: state.required_modalities.length ? state.required_modalities : ['text'],
  });

  const chosen = routed.primary?.id || state.selected_model || 'gemini-3.1-flash-lite';
  const event = emitStage(
    hooks,
    'Model Selection',
    routed.primary ? 'completed' : 'failed',
    routed.primary
      ? `Routed to ${routed.primary.label} (${routed.candidates.length} compatible model(s)).`
      : `No healthy model matched requirements: ${routed.rejectionReasons.join('; ')}`,
    start,
  );

  return {
    selected_model: chosen,
    provider_healthy: Boolean(routed.primary),
    stage_events: [event],
  };
}

// 4. Provider Health Node (Circuit Breaker & Availability Check)
async function providerHealthNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);
  const info = getModelInfo(state.selected_model);

  let healthy = false;
  let detail = '';

  if (!info || info.status === 'unconfigured') {
    detail = `${state.selected_model} is not configured on the server.`;
  } else {
    const circuitKey = `${info.provider}:${info.id}`;
    if (!circuitBreaker.canExecute(circuitKey)) {
      detail = `Circuit breaker OPEN for ${info.label}; routing to compatible fallback.`;
    } else {
      const missingModalities = state.required_modalities.filter((m) => !info.inputModalities.includes(m));
      if (missingModalities.length > 0) {
        detail = `${info.label} does not support ${missingModalities.join(', ')} input.`;
      } else {
        healthy = true;
        detail = `${info.label} circuit ${circuitBreaker.getState(circuitKey)} · ready.`;
      }
    }
  }

  const event = emitStage(hooks, 'Provider Health', healthy ? 'completed' : 'failed', detail, start);
  return { provider_healthy: healthy, stage_events: [event] };
}

function routeAfterHealth(state: InfinityGraphState): string {
  if (state.provider_healthy) return 'model_execution_node';
  return 'fallback_routing_node';
}

function getAgentMetadata(intent: DetectedIntent, useSearch: boolean): { label: string; directive: string; search: boolean } {
  switch (intent) {
    case 'research':
      return {
        label: 'Research Agent',
        directive: 'You are the INFINITY AI Research Agent. Synthesize evidence accurately, distinguish verified facts from uncertainty, and cite sources clearly.',
        search: useSearch,
      };
    case 'coding':
      return {
        label: 'Coding Agent',
        directive: 'You are the INFINITY AI Coding Agent. Deliver clean, production-grade code, root-cause debugging, and security-conscious reviews.',
        search: useSearch,
      };
    case 'data_analysis':
      return {
        label: 'Data Analysis Agent',
        directive: 'You are the INFINITY AI Data Analysis Agent. Interpret dataset statistics, highlight anomalies and distributions, and present clear tabular summaries.',
        search: useSearch,
      };
    case 'document':
      return {
        label: 'Document Agent',
        directive: 'You are the INFINITY AI Document Agent. Extract structured insights from PDFs and documents strictly grounded in the provided text and attachments.',
        search: useSearch,
      };
    case 'multimodal':
      return {
        label: 'Multimodal Agent',
        directive: 'You are the INFINITY AI Multimodal Agent. Analyze attached images, audio, and video frames accurately without guessing unreadable details.',
        search: useSearch,
      };
    case 'multi_agent':
      return {
        label: 'Workflow Coordinator Agent',
        directive: 'You are the INFINITY AI Workflow Coordinator Agent. Synthesize multi-step findings into a cohesive, actionable executive deliverable.',
        search: useSearch,
      };
    default:
      return {
        label: 'Conversational Engine',
        directive: 'You are INFINITY AI, an enterprise intelligence platform. Provide accurate, structured, helpful answers grounded in session context.',
        search: useSearch,
      };
  }
}

// 5. Model Execution Node (Single-attempt adapter invocation; retries owned cleanly by retry_node)
async function modelExecutionNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);
  const meta = getAgentMetadata(state.detected_intent, state.use_search);
  const toolOutputs = [...state.tool_results];

  // Controlled JS VM sandbox for Coding Agent when requested (runs once)
  if (state.detected_intent === 'coding' && state.model_retry_count === 0 && !state.failover_used) {
    const wantsRun = /\b(run|execute|evaluate|output|test)\b/i.test(state.user_query);
    const jsMatch = state.user_query.match(/```(?:js|javascript)\n([\s\S]*?)```/i);
    if (wantsRun && jsMatch?.[1]) {
      const sandboxRes = runSandboxedJavaScript(jsMatch[1]);
      toolOutputs.push(
        sandboxRes.success
          ? `Sandbox JS Execution (${sandboxRes.durationMs}ms):\nLogs: ${sandboxRes.logs.join(' | ') || 'none'}\nReturn Value: ${sandboxRes.output || 'undefined'}`
          : `Sandbox JS Error: ${sandboxRes.error}`,
      );
    }
  }

  const modeRule =
    state.response_mode === 'concise'
      ? 'Keep the response concise, structured, and direct.'
      : 'Provide a thorough, well-structured, comprehensive response with clear headings or tables where useful.';

  const memorySection =
    state.retrieved_documents.length > 0
      ? `\n\n[Retrieved Persistent Memory]\n${state.retrieved_documents
          .map((d, i) => `(${i + 1}) ${d.title} [relevance=${d.score}]: ${d.content}`)
          .join('\n')}`
      : '';
  const uploadedSection = state.uploaded_context ? `\n\n[Uploaded Workspace Context]\n${state.uploaded_context}` : '';
  const toolSection = toolOutputs.length > 0 ? `\n\n[Executed Tool Outputs]\n${toolOutputs.join('\n')}` : '';
  const retryNote =
    state.retry_count > 0 && state.validation_result?.notes
      ? `\n\n[Quality Refinement Note]: Previous draft flagged: ${state.validation_result.notes}. Correct this cleanly.`
      : '';

  const systemInstruction = `${meta.directive}\n${modeRule}\nRules: Never invent facts, tool outputs, or citations. If information is missing, state it transparently.${memorySection}${uploadedSection}${toolSection}${retryNote}`;

  const modelInfo = getModelInfo(state.selected_model);
  const provider = modelInfo?.provider || 'gemini';
  const circuitKey = `${provider}:${state.selected_model}`;
  const attempted = state.attempted_models.includes(state.selected_model)
    ? state.attempted_models
    : [...state.attempted_models, state.selected_model];

  let emittedText = '';
  try {
    const result = await generateWithAdapter({
      modelId: state.selected_model,
      systemInstruction,
      prompt: state.user_query,
      history: state.conversation_history,
      attachments: state.multimodal_parts,
      requiredModalities: state.required_modalities,
      useSearch: meta.search,
      thinkingLevel: state.response_mode === 'detailed' ? 'high' : 'medium',
      signal: hooks.signal,
      onToken: hooks.onToken
        ? (chunk) => {
            emittedText += chunk;
            hooks.onToken?.(chunk);
          }
        : undefined,
    });

    circuitBreaker.recordSuccess(circuitKey);
    providerHealth.recordSuccess(state.selected_model, provider, Date.now() - start);

    const memoryCitations: CitationItem[] = state.retrieved_documents.map((d) => ({
      title: d.title,
      snippet: d.content.slice(0, 140),
      sourceType: 'memory',
    }));

    const event = emitStage(
      hooks,
      `Agent Execution (${meta.label})`,
      'completed',
      `Generated response via ${result.modelUsed}.`,
      start,
    );

    return {
      agent_used: meta.label,
      tool_results: toolOutputs,
      attempted_models: attempted,
      final_response: result.text,
      citations: [...result.citations, ...memoryCitations],
      last_error: null,
      partial_response: '',
      interrupted_after_partial: false,
      stage_events: [event],
    };
  } catch (rawErr) {
    const classified = classifyProviderError(rawErr);
    const interrupted = emittedText.length > 0;

    if (classified.category !== 'cancelled') {
      const countsTowardBreaker =
        !interrupted &&
        (classified.category === 'transient_overload' ||
          classified.category === 'rate_limit' ||
          classified.category === 'timeout' ||
          classified.category === 'server_error');
      circuitBreaker.recordFailure(circuitKey, countsTowardBreaker);
      providerHealth.recordFailure(
        state.selected_model,
        provider,
        classified.httpStatus,
        classified.category,
        classified.category === 'timeout',
      );
    }

    const event = emitStage(
      hooks,
      `Model Execution (${state.selected_model})`,
      'failed',
      interrupted
        ? `Interrupted after partial output (${classified.httpStatus}).`
        : `${classified.userMessage} (HTTP ${classified.httpStatus})`,
      start,
    );

    return {
      agent_used: meta.label,
      tool_results: toolOutputs,
      attempted_models: attempted,
      last_error: classified,
      partial_response: emittedText,
      interrupted_after_partial: interrupted,
      stage_events: [event],
    };
  }
}

function routeAfterExecution(state: InfinityGraphState): string {
  if (!state.last_error) return 'response_validation_node';
  return 'error_classification_node';
}

// 6. Error Classification Node
async function errorClassificationNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);
  const err = state.last_error!;

  const detail = state.interrupted_after_partial
    ? 'Partial stream already sent to client; halting automatic failover to prevent duplicate text.'
    : `Classified as ${err.category} (HTTP ${err.httpStatus}) · retryable=${err.retryable} · fallbackEligible=${err.fallbackEligible}.`;

  const event = emitStage(hooks, 'Error Classification', 'completed', detail, start);
  return { stage_events: [event] };
}

function routeAfterClassification(state: InfinityGraphState): string {
  const err = state.last_error;
  if (!err) return 'response_validation_node';

  if (err.category === 'cancelled' || state.interrupted_after_partial) {
    return 'finalize_response_node';
  }

  const elapsed = Date.now() - state.started_at_ms;
  // On timeout, fail over directly to a faster compatible model rather than repeating a long timeout
  if (err.category === 'timeout' && err.fallbackEligible) {
    return 'fallback_routing_node';
  }
  if (
    err.retryable &&
    state.model_retry_count < DEFAULT_RETRY_POLICY.maxRetries &&
    elapsed < DEFAULT_RETRY_POLICY.maxRequestDurationMs
  ) {
    return 'retry_node';
  }

  if (err.fallbackEligible) {
    return 'fallback_routing_node';
  }

  return 'finalize_response_node';
}

// 7. Retry Node (Bounded exponential backoff + jitter + Retry-After)
async function retryNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);
  const err = state.last_error!;
  const info = getModelInfo(state.selected_model);
  const delayMs = computeRetryDelayMs(state.model_retry_count, err, DEFAULT_RETRY_POLICY);

  providerHealth.recordRetry(state.selected_model, info?.provider || 'gemini');

  const event = emitStage(
    hooks,
    'Retry Recovery',
    'retried',
    `Attempt ${state.model_retry_count + 1}/${DEFAULT_RETRY_POLICY.maxRetries} for ${state.selected_model} in ${delayMs}ms.`,
    start,
  );

  await sleepWithAbort(delayMs, hooks.signal);

  return {
    model_retry_count: state.model_retry_count + 1,
    stage_events: [event],
  };
}

// 8. Fallback Routing Node (Selects next compatible model preserving context & modality rules)
async function fallbackRoutingNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);
  const failedInfo = getModelInfo(state.selected_model) || getRegisteredModels()[0];
  const skipSameProvider = state.last_error?.skipSameProvider ?? false;

  const nextExcluded = [...state.excluded_providers];
  if (skipSameProvider && !nextExcluded.includes(failedInfo.provider)) {
    nextExcluded.push(failedInfo.provider);
  }

  const fallbackModel = selectNextFallbackModel({
    failedModel: failedInfo,
    skipSameProvider,
    requiredModalities: state.required_modalities.length ? state.required_modalities : ['text'],
    attemptedModelIds: state.attempted_models,
    excludedProviders: nextExcluded,
  });

  if (!fallbackModel) {
    const event = emitStage(
      hooks,
      'Fallback Routing',
      'failed',
      'No compatible fallback model is currently available.',
      start,
    );
    return {
      provider_healthy: false,
      excluded_providers: nextExcluded,
      stage_events: [event],
    };
  }

  providerHealth.recordFallback(failedInfo.id, failedInfo.provider);
  hooks.onFailover?.({
    fromModel: failedInfo.id,
    toModel: fallbackModel.id,
    reason: state.last_error?.userMessage || 'Primary model temporarily unavailable.',
  });

  const event = emitStage(
    hooks,
    'Fallback Routing',
    'retried',
    `Switching from ${failedInfo.label} to ${fallbackModel.label}.`,
    start,
  );

  return {
    selected_model: fallbackModel.id,
    model_retry_count: 0,
    failover_used: true,
    last_error: null,
    excluded_providers: nextExcluded,
    stage_events: [event],
  };
}

function routeAfterFallback(state: InfinityGraphState): string {
  if (!state.provider_healthy && state.last_error) {
    return 'finalize_response_node';
  }
  return 'provider_health_node';
}

// 9. Response Validation Node
async function responseValidationNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);
  const text = (state.final_response || '').trim();

  let passed = true;
  let notes = 'Response passed completeness and structural validation.';
  let groundedness: ValidationOutcome['groundedness'] = 'general_knowledge';

  if (text.length < 12) {
    passed = false;
    notes = 'Generated response was too brief or empty.';
  } else if (state.citations.length > 0 || state.uploaded_context.length > 0) {
    groundedness = 'grounded';
  } else if (state.retrieved_documents.length > 0) {
    groundedness = 'partially_grounded';
  }

  const event = emitStage(
    hooks,
    'Response Validation',
    passed ? 'completed' : 'retried',
    notes,
    start,
  );

  return {
    validation_result: { passed, groundedness, notes },
    retry_count: passed ? state.retry_count : state.retry_count + 1,
    stage_events: [event],
  };
}

function routeAfterValidation(state: InfinityGraphState): string {
  if (!state.validation_result?.passed && state.retry_count <= 1) {
    return 'model_execution_node';
  }
  return 'finalize_response_node';
}

// 10. Finalize Response Node
async function finalizeResponseNode(state: InfinityGraphState, config?: { configurable?: Record<string, unknown> }) {
  const start = Date.now();
  const hooks = getHooks(config);

  const event = emitStage(
    hooks,
    'Final Response',
    state.last_error ? 'failed' : 'completed',
    state.last_error
      ? 'Preserved conversation state after provider failure.'
      : 'Persisted checkpoint and finalized output.',
    start,
  );

  return { stage_events: [event] };
}

const memoryCheckpointer = new MemorySaver();

const workflowBuilder = new StateGraph(GraphState)
  .addNode('input_processing_node', inputProcessingNode)
  .addNode('intent_detection_node', intentDetectionNode)
  .addNode('model_selection_node', modelSelectionNode)
  .addNode('provider_health_node', providerHealthNode)
  .addNode('model_execution_node', modelExecutionNode)
  .addNode('error_classification_node', errorClassificationNode)
  .addNode('retry_node', retryNode)
  .addNode('fallback_routing_node', fallbackRoutingNode)
  .addNode('response_validation_node', responseValidationNode)
  .addNode('finalize_response_node', finalizeResponseNode)
  .addEdge(START, 'input_processing_node')
  .addEdge('input_processing_node', 'intent_detection_node')
  .addEdge('intent_detection_node', 'model_selection_node')
  .addEdge('model_selection_node', 'provider_health_node')
  .addConditionalEdges('provider_health_node', routeAfterHealth, {
    model_execution_node: 'model_execution_node',
    fallback_routing_node: 'fallback_routing_node',
  })
  .addConditionalEdges('model_execution_node', routeAfterExecution, {
    response_validation_node: 'response_validation_node',
    error_classification_node: 'error_classification_node',
  })
  .addConditionalEdges('error_classification_node', routeAfterClassification, {
    retry_node: 'retry_node',
    fallback_routing_node: 'fallback_routing_node',
    finalize_response_node: 'finalize_response_node',
    response_validation_node: 'response_validation_node',
  })
  .addEdge('retry_node', 'model_execution_node')
  .addConditionalEdges('fallback_routing_node', routeAfterFallback, {
    provider_health_node: 'provider_health_node',
    finalize_response_node: 'finalize_response_node',
  })
  .addConditionalEdges('response_validation_node', routeAfterValidation, {
    model_execution_node: 'model_execution_node',
    finalize_response_node: 'finalize_response_node',
  })
  .addEdge('finalize_response_node', END);

export const infinityGraph = workflowBuilder.compile({
  checkpointer: memoryCheckpointer,
});

export interface ExecuteGraphParams {
  userId: string;
  conversationId: string;
  userQuery: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  fileIds?: string[];
  selectedModel?: string;
  responseMode?: 'concise' | 'detailed';
  useSearch?: boolean;
  forcedAgent?: string;
  signal?: AbortSignal;
  onStage?: (event: StageEvent) => void;
  onToken?: (token: string) => void;
  onFailover?: (info: { fromModel: string; toModel: string; reason: string }) => void;
}

export async function executeInfinityWorkflow(params: ExecuteGraphParams) {
  const startedAt = Date.now();

  const result = await infinityGraph.invoke(
    {
      user_query: params.userQuery,
      conversation_id: params.conversationId,
      user_id: params.userId,
      conversation_history: params.history,
      file_ids: params.fileIds || [],
      uploaded_context: '',
      multimodal_parts: [],
      required_modalities: ['text'],
      detected_intent: 'conversational',
      forced_agent: params.forcedAgent,
      selected_model: params.selectedModel || 'gemini-3.1-flash-lite',
      response_mode: params.responseMode || 'detailed',
      use_search: Boolean(params.useSearch),
      retrieved_documents: [],
      execution_plan: [],
      tool_results: [],
      agent_used: 'Conversational Engine',
      provider_healthy: true,
      attempted_models: [],
      excluded_providers: [],
      model_retry_count: 0,
      failover_used: false,
      last_error: null,
      partial_response: '',
      interrupted_after_partial: false,
      started_at_ms: startedAt,
      validation_result: { passed: true, groundedness: 'general_knowledge', notes: '' },
      retry_count: 0,
      final_response: '',
      citations: [],
      chart_data: undefined,
      stage_events: [],
    },
    {
      configurable: {
        thread_id: `${params.userId}:${params.conversationId}`,
        onStage: params.onStage,
        onToken: params.onToken,
        onFailover: params.onFailover,
        signal: params.signal,
      },
    },
  );

  const latencyMs = Date.now() - startedAt;

  return {
    finalResponse: result.final_response,
    partialResponse: result.partial_response,
    interruptedAfterPartial: result.interrupted_after_partial,
    error: result.last_error,
    failoverUsed: result.failover_used,
    attemptedModels: result.attempted_models,
    detectedIntent: result.detected_intent,
    agentUsed: result.agent_used,
    selectedModel: result.selected_model,
    citations: result.citations,
    chartData: result.chart_data,
    validation: result.validation_result,
    executionSummary: result.stage_events,
    latencyMs,
  };
}

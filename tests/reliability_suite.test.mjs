import test from 'node:test';
import assert from 'node:assert/strict';
import { executeWithReliability } from '../server/ai/reliability/recovery.ts';
import { CircuitBreakerManager } from '../server/ai/reliability/circuitBreaker.ts';
import { classifyProviderError } from '../server/ai/reliability/errorClassifier.ts';
import { routeCompatibleModels } from '../server/ai/routing/modelRouter.ts';
import { StreamManager } from '../server/ai/streaming/streamManager.ts';

function buildTestRegistry(overrides = {}) {
  const base = [
    {
      id: 'gemini-4-hydrogen',
      label: 'Gemini 4 Flash',
      provider: 'gemini',
      role: 'Primary',
      apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen',
      authEnvVar: 'GEMINI_API_KEY',
      timeoutMs: 10000,
      priority: 1,
      fallbackPriority: 10,
      costTier: 'standard',
      maxContextTokens: 1_000_000,
      inputModalities: ['text', 'image', 'pdf', 'audio', 'video', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'vision', 'pdf', 'audio_in', 'video', 'code'],
      contextWindow: '1M tokens',
      status: 'available',
      statusReason: 'Configured',
      isDefault: true,
    },
    {
      id: 'gpt-4o',
      label: 'GPT-4o',
      provider: 'openai',
      role: 'Secondary Multimodal Fallback',
      apiEndpoint: 'https://api.openai.com/v1/chat/completions',
      authEnvVar: 'OPENAI_API_KEY',
      timeoutMs: 10000,
      priority: 2,
      fallbackPriority: 15,
      costTier: 'high',
      maxContextTokens: 128_000,
      inputModalities: ['text', 'image', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'vision', 'code'],
      contextWindow: '128K tokens',
      status: 'available',
      statusReason: 'Configured',
    },
    {
      id: 'Qwen/Qwen2.5-72B-Instruct',
      label: 'Qwen 2.5 72B',
      provider: 'huggingface',
      role: 'Text-only Fallback',
      apiEndpoint: 'https://api-inference.huggingface.co/models/Qwen/Qwen2.5-72B-Instruct/v1/chat/completions',
      authEnvVar: 'HUGGINGFACE_API_KEY',
      timeoutMs: 10000,
      priority: 3,
      fallbackPriority: 25,
      costTier: 'low',
      maxContextTokens: 32_000,
      inputModalities: ['text', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'code'],
      contextWindow: '32K tokens',
      status: 'available',
      statusReason: 'Configured',
    },
    {
      id: 'llama3.2',
      label: 'Ollama Llama 3.2',
      provider: 'ollama',
      role: 'Tertiary Local Fallback',
      apiEndpoint: 'http://localhost:11434/api/chat',
      authEnvVar: 'OLLAMA_BASE_URL',
      timeoutMs: 15000,
      priority: 4,
      fallbackPriority: 40,
      costTier: 'low',
      maxContextTokens: 128_000,
      inputModalities: ['text', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'code'],
      contextWindow: '128K tokens',
      status: 'available',
      statusReason: 'Configured',
    },
  ];

  const mapped = base.map((m) => (overrides[m.id] ? { ...m, ...overrides[m.id] } : m));
  for (const [key, value] of Object.entries(overrides)) {
    if (!mapped.some((m) => m.id === key) && value) {
      mapped.push(value);
    }
  }
  return mapped;
}

const instantSleep = async () => {};

const baseRequest = {
  systemInstruction: 'System directive: stay accurate and grounded.',
  prompt: 'Summarize architectural reliability requirements.',
  history: [
    { role: 'user', content: 'Earlier turn question' },
    { role: 'assistant', content: 'Earlier turn answer' },
  ],
  attachments: [],
  requiredModalities: ['text'],
  useSearch: false,
};

test('1. Primary model succeeds on first attempt', async () => {
  const breaker = new CircuitBreakerManager();
  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: instantSleep,
    invokeAdapter: async (req) => ({
      text: `Success from ${req.modelId}`,
      citations: [],
      modelUsed: req.modelId,
    }),
  });

  assert.equal(res.success, true);
  assert.equal(res.failoverUsed, false);
  assert.equal(res.retryAttempts, 0);
  assert.deepEqual(res.attemptedModels, ['gemini-4-hydrogen']);
  assert.equal(res.result?.text, 'Success from gemini-4-hydrogen');
});

test('2. Primary model returns 503 -> retries and fails over cleanly', async () => {
  const breaker = new CircuitBreakerManager({ failureThreshold: 5, recoveryTimeoutMs: 30_000 });
  let primaryCalls = 0;
  const failovers = [];

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: instantSleep,
    retryPolicy: { maxRetries: 2, baseDelaysMs: [10, 20, 40], maxRequestDurationMs: 5000, jitterRatio: 0 },
    callbacks: {
      onFailover: (info) => failovers.push({ fromModel: info.fromModel, toModel: info.toModel }),
    },
    invokeAdapter: async (req) => {
      if (req.modelId === 'gemini-4-hydrogen') {
        primaryCalls += 1;
        const err = new Error('HTTP 503 Service Unavailable: high demand');
        err.status = 503;
        throw err;
      }
      return { text: `Fallback response from ${req.modelId}`, citations: [], modelUsed: req.modelId };
    },
  });

  assert.equal(res.success, true);
  assert.equal(primaryCalls, 3); // 1 initial + 2 retries
  assert.equal(res.retryAttempts, 2);
  assert.equal(res.failoverUsed, true);
  assert.equal(res.result?.modelUsed, 'gpt-4o');
  assert.equal(failovers.length, 1);
  assert.deepEqual(failovers[0], { fromModel: 'gemini-4-hydrogen', toModel: 'gpt-4o' });
});

test('3. Primary model returns 429 rate limit -> honors Retry-After and fails over if exhausted', async () => {
  const breaker = new CircuitBreakerManager({ failureThreshold: 5, recoveryTimeoutMs: 30_000 });
  const recordedDelays = [];

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: async (ms) => {
      recordedDelays.push(ms);
    },
    retryPolicy: { maxRetries: 1, baseDelaysMs: [100, 200], maxRequestDurationMs: 15_000, jitterRatio: 0 },
    invokeAdapter: async (req) => {
      if (req.modelId === 'gemini-4-hydrogen') {
        const err = new Error('HTTP 429 Too Many Requests');
        err.status = 429;
        err.retryAfter = '2';
        throw err;
      }
      return { text: 'Recovered via secondary after 429', citations: [], modelUsed: req.modelId };
    },
  });

  assert.equal(res.success, true);
  assert.equal(recordedDelays[0], 2000);
  assert.equal(res.failoverUsed, true);
  assert.equal(res.result?.modelUsed, 'gpt-4o');
});

test('4. Provider timeout (408) retries and fails over safely', async () => {
  const breaker = new CircuitBreakerManager({ failureThreshold: 5, recoveryTimeoutMs: 30_000 });

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: instantSleep,
    retryPolicy: { maxRetries: 1, baseDelaysMs: [10], maxRequestDurationMs: 5000, jitterRatio: 0 },
    invokeAdapter: async (req) => {
      if (req.modelId === 'gemini-4-hydrogen') {
        const err = new Error('Request timeout after 28000ms');
        err.status = 408;
        throw err;
      }
      return { text: 'Answered by fallback after timeout', citations: [], modelUsed: req.modelId };
    },
  });

  assert.equal(res.success, true);
  assert.equal(res.retryAttempts, 1);
  assert.equal(res.failoverUsed, true);
  assert.equal(res.result?.modelUsed, 'gpt-4o');
});

test('5. Authentication failure (401/403) does NOT retry broken provider and skips straight to cross-provider fallback', async () => {
  const breaker = new CircuitBreakerManager();
  const callsByModel = {};

  const registry = buildTestRegistry({
    'gemini-3.1-flash-lite': {
      id: 'gemini-3.1-flash-lite',
      label: 'Gemini Flash Lite',
      provider: 'gemini',
      role: 'Same-provider sibling',
      apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite',
      authEnvVar: 'GEMINI_API_KEY',
      timeoutMs: 10000,
      priority: 2,
      fallbackPriority: 12,
      costTier: 'low',
      maxContextTokens: 1_000_000,
      inputModalities: ['text', 'image', 'pdf', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'vision', 'code'],
      contextWindow: '1M',
      status: 'available',
      statusReason: 'Configured',
    },
  });

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: registry,
    breaker,
    sleepFn: instantSleep,
    invokeAdapter: async (req) => {
      callsByModel[req.modelId] = (callsByModel[req.modelId] || 0) + 1;
      if (req.modelId.startsWith('gemini')) {
        const err = new Error('HTTP 401 Unauthorized: API key invalid');
        err.status = 401;
        throw err;
      }
      return { text: `Cross-provider response via ${req.modelId}`, citations: [], modelUsed: req.modelId };
    },
  });

  assert.equal(res.success, true);
  assert.equal(callsByModel['gemini-4-hydrogen'], 1);
  assert.equal(callsByModel['gemini-3.1-flash-lite'] || 0, 0);
  assert.equal(res.result?.modelUsed, 'gpt-4o');
  assert.equal(res.retryAttempts, 0);
});

test('6. Invalid model configuration (404 / unconfigured) does not retry and fails gracefully', async () => {
  const breaker = new CircuitBreakerManager();
  let calls = 0;

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry({
      'gpt-4o': { status: 'unconfigured' },
      'Qwen/Qwen2.5-72B-Instruct': { status: 'unconfigured' },
      'llama3.2': { status: 'unconfigured' },
    }),
    breaker,
    sleepFn: instantSleep,
    invokeAdapter: async () => {
      calls += 1;
      const err = new Error('HTTP 404 Model endpoint not found');
      err.status = 404;
      throw err;
    },
  });

  assert.equal(res.success, false);
  assert.equal(calls, 1);
  assert.equal(res.error?.category, 'model_not_found');
  assert.equal(res.error?.httpStatus, 404);
});

test('7. Fallback model succeeds and preserves systemInstruction and prompt', async () => {
  const breaker = new CircuitBreakerManager({ failureThreshold: 5, recoveryTimeoutMs: 30_000 });
  let capturedSystem = '';
  let capturedPrompt = '';

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: instantSleep,
    retryPolicy: { maxRetries: 0, baseDelaysMs: [10], maxRequestDurationMs: 5000, jitterRatio: 0 },
    invokeAdapter: async (req) => {
      if (req.modelId === 'gemini-4-hydrogen') {
        const err = new Error('503 Service Unavailable');
        err.status = 503;
        throw err;
      }
      capturedSystem = req.systemInstruction;
      capturedPrompt = req.prompt;
      return { text: 'Preserved context fallback output', citations: [], modelUsed: req.modelId };
    },
  });

  assert.equal(res.success, true);
  assert.equal(capturedSystem, baseRequest.systemInstruction);
  assert.equal(capturedPrompt, baseRequest.prompt);
});

test('8. Fallback models also fail -> returns safe user-facing failure without fabricated answer', async () => {
  const breaker = new CircuitBreakerManager({ failureThreshold: 5, recoveryTimeoutMs: 30_000 });

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: instantSleep,
    retryPolicy: { maxRetries: 0, baseDelaysMs: [10], maxRequestDurationMs: 5000, jitterRatio: 0 },
    invokeAdapter: async () => {
      const err = new Error('503 Service Unavailable');
      err.status = 503;
      throw err;
    },
  });

  assert.equal(res.success, false);
  assert.equal(res.attemptedModels.length, 4);
  assert.ok(res.error);
  assert.equal(res.error.httpStatus, 503);
  assert.equal(res.result, undefined);
});

test('9 & 10. Circuit breaker opens after failure threshold and recovers via HALF_OPEN -> CLOSED', async () => {
  let fakeNow = 1000;
  const breaker = new CircuitBreakerManager({ failureThreshold: 3, recoveryTimeoutMs: 30_000 }, () => fakeNow);
  const key = 'gemini:gemini-4-hydrogen';

  assert.equal(breaker.getState(key), 'CLOSED');
  breaker.recordFailure(key, true);
  breaker.recordFailure(key, true);
  assert.equal(breaker.getState(key), 'CLOSED');
  breaker.recordFailure(key, true);
  assert.equal(breaker.getState(key), 'OPEN');
  assert.equal(breaker.isAvailable(key), false);

  const registry = buildTestRegistry();
  const routedWhileOpen = routeCompatibleModels({
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: registry,
    breaker,
  });
  assert.equal(routedWhileOpen.primary?.id, 'gpt-4o');

  fakeNow += 31_000;
  assert.equal(breaker.getState(key), 'HALF_OPEN');
  assert.equal(breaker.canExecute(key), true);
  assert.equal(breaker.canExecute(key), false);

  breaker.recordSuccess(key);
  assert.equal(breaker.getState(key), 'CLOSED');
  assert.equal(breaker.canExecute(key), true);
});

test('11. Streaming fails BEFORE first token -> safe fallback succeeds cleanly', async () => {
  const breaker = new CircuitBreakerManager({ failureThreshold: 5, recoveryTimeoutMs: 30_000 });
  const receivedTokens = [];

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: instantSleep,
    retryPolicy: { maxRetries: 0, baseDelaysMs: [10], maxRequestDurationMs: 5000, jitterRatio: 0 },
    callbacks: {
      onToken: (t) => receivedTokens.push(t),
    },
    invokeAdapter: async (req) => {
      if (req.modelId === 'gemini-4-hydrogen') {
        const err = new Error('503 Service Unavailable before first token');
        err.status = 503;
        throw err;
      }
      req.onToken?.('Hello ');
      req.onToken?.('world!');
      return { text: 'Hello world!', citations: [], modelUsed: req.modelId };
    },
  });

  assert.equal(res.success, true);
  assert.equal(res.interruptedAfterPartial, false);
  assert.equal(receivedTokens.join(''), 'Hello world!');
  assert.equal(res.result?.modelUsed, 'gpt-4o');
});

test('12. Streaming fails AFTER partial output -> halts without duplicate restart and preserves partial text', async () => {
  const breaker = new CircuitBreakerManager({ failureThreshold: 5, recoveryTimeoutMs: 30_000 });
  const receivedTokens = [];
  let fallbackCalled = false;

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: instantSleep,
    retryPolicy: { maxRetries: 2, baseDelaysMs: [10, 20], maxRequestDurationMs: 5000, jitterRatio: 0 },
    callbacks: {
      onToken: (t) => receivedTokens.push(t),
    },
    invokeAdapter: async (req) => {
      if (req.modelId !== 'gemini-4-hydrogen') {
        fallbackCalled = true;
      }
      req.onToken?.('Partial prefix ');
      const err = new Error('503 Mid-stream disconnect');
      err.status = 503;
      throw err;
    },
  });

  assert.equal(res.success, false);
  assert.equal(res.interruptedAfterPartial, true);
  assert.equal(res.partialText, 'Partial prefix ');
  assert.equal(receivedTokens.join(''), 'Partial prefix ');
  assert.equal(fallbackCalled, false);
  assert.equal(res.attemptedModels.length, 1);
});

test('13. Image task never selects a text-only model when vision models are unavailable', () => {
  const breaker = new CircuitBreakerManager();
  const registry = buildTestRegistry({
    'gemini-4-hydrogen': { status: 'unconfigured' },
    'gpt-4o': { status: 'unconfigured' },
  });

  const decision = routeCompatibleModels({
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text', 'image'],
    registryOverride: registry,
    breaker,
  });

  assert.equal(decision.primary, null);
  assert.equal(decision.candidates.length, 0);
  assert.ok(decision.rejectionReasons.some((r) => r.includes('missing required image modality')));
});

test('14. Conversation history survives across primary failure to fallback model', async () => {
  const breaker = new CircuitBreakerManager({ failureThreshold: 5, recoveryTimeoutMs: 30_000 });
  let fallbackHistory = [];

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: buildTestRegistry(),
    breaker,
    sleepFn: instantSleep,
    retryPolicy: { maxRetries: 0, backoffScheduleMs: [10], maxRequestDurationMs: 5000, jitterRatio: 0 },
    invokeAdapter: async (req) => {
      if (req.modelId === 'gemini-4-hydrogen') {
        const err = new Error('503 overload');
        err.status = 503;
        throw err;
      }
      fallbackHistory = req.history;
      return { text: 'Continued with full history', citations: [], modelUsed: req.modelId };
    },
  });

  assert.equal(res.success, true);
  assert.deepEqual(fallbackHistory, baseRequest.history);
});

test('15. Duplicate requests are prevented on the same active conversation stream', () => {
  const manager = new StreamManager();
  const first = manager.acquireStreamSlot({
    userId: 'user_1',
    conversationId: 'conv_abc',
    message: 'Analyze reliability metrics',
    fileIds: [],
  });
  assert.equal(first.allowed, true);
  assert.ok(first.requestId);

  const duplicate = manager.acquireStreamSlot({
    userId: 'user_1',
    conversationId: 'conv_abc',
    message: 'Analyze reliability metrics',
    fileIds: [],
  });
  assert.equal(duplicate.allowed, false);
  assert.match(duplicate.reason || '', /duplicate|in progress/i);

  const otherConv = manager.acquireStreamSlot({
    userId: 'user_1',
    conversationId: 'conv_xyz',
    message: 'Analyze reliability metrics',
    fileIds: [],
  });
  assert.equal(otherConv.allowed, true);

  manager.releaseStreamSlot('user_1', 'conv_abc', first.requestId);
  const nextTurn = manager.acquireStreamSlot({
    userId: 'user_1',
    conversationId: 'conv_abc',
    message: 'Follow-up message',
    fileIds: [],
  });
  assert.equal(nextTurn.allowed, true);
});

test('HTTP error classifier separates transient vs non-retryable categories', () => {
  assert.equal(classifyProviderError(Object.assign(new Error('Bad'), { status: 400 })).retryable, false);
  assert.equal(classifyProviderError(Object.assign(new Error('Unauth'), { status: 401 })).skipSameProvider, true);
  assert.equal(classifyProviderError(Object.assign(new Error('Forbidden'), { status: 403 })).fallbackEligible, true);
  assert.equal(classifyProviderError(Object.assign(new Error('Missing'), { status: 404 })).retryable, false);
  assert.equal(classifyProviderError(Object.assign(new Error('Timeout'), { status: 408 })).retryable, true);
  assert.equal(classifyProviderError(Object.assign(new Error('Quota'), { status: 429 })).category, 'rate_limit');
  const quotaErr = classifyProviderError(
    Object.assign(new Error('You exceeded your current quota, please check your plan and billing details.'), { status: 429 }),
  );
  assert.equal(quotaErr.category, 'rate_limit');
  assert.equal(quotaErr.retryable, false);
  assert.equal(quotaErr.fallbackEligible, true);
  assert.equal(quotaErr.skipSameProvider, false);
  assert.equal(classifyProviderError(Object.assign(new Error('Bad GW'), { status: 502 })).retryable, true);
  assert.equal(classifyProviderError(Object.assign(new Error('High demand'), { status: 503 })).category, 'transient_overload');
  assert.equal(classifyProviderError(Object.assign(new Error('GW Timeout'), { status: 504 })).category, 'timeout');
});

test('16. Primary model 429 quota error fails over to compatible Gemini Flash Lite when external providers are unconfigured', async () => {
  const breaker = new CircuitBreakerManager();
  const registry = buildTestRegistry({
    'gpt-4o': { status: 'unconfigured' },
    'Qwen/Qwen2.5-72B-Instruct': { status: 'unconfigured' },
    'llama3.2': { status: 'unconfigured' },
    'gemini-3.1-flash-lite': {
      id: 'gemini-3.1-flash-lite',
      label: 'Gemini Flash Lite (General)',
      provider: 'gemini',
      role: 'Fast general fallback',
      apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite',
      authEnvVar: 'GEMINI_API_KEY',
      timeoutMs: 20000,
      priority: 1,
      fallbackPriority: 10,
      costTier: 'low',
      maxContextTokens: 1_000_000,
      inputModalities: ['text', 'image', 'pdf', 'code'],
      outputModalities: ['text', 'json'],
      capabilities: ['text', 'code', 'vision', 'pdf'],
      contextWindow: '1M tokens',
      status: 'available',
      statusReason: 'Configured',
    },
  });

  const res = await executeWithReliability({
    request: baseRequest,
    preferredModelId: 'gemini-4-hydrogen',
    requiredModalities: ['text'],
    registryOverride: registry,
    breaker,
    sleepFn: instantSleep,
    invokeAdapter: async (req) => {
      if (req.modelId === 'gemini-4-hydrogen') {
        const err = new Error('You exceeded your current quota, please check your plan and billing details.');
        err.status = 429;
        throw err;
      }
      return { text: `Answered via ${req.modelId}`, citations: [], modelUsed: req.modelId };
    },
  });

  assert.equal(res.success, true);
  assert.equal(res.failoverUsed, true);
  assert.equal(res.result?.modelUsed, 'gemini-3.1-flash-lite');
});

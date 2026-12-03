import type { RegisteredModel } from '../models/registry.ts';
import type { InputModality } from '../models/capabilities.ts';
import type { AdapterGenerateRequest, AdapterGenerateResult } from '../models/adapters.ts';
import { classifyProviderError, type ClassifiedError } from './errorClassifier.ts';
import { circuitBreaker, CircuitBreakerManager } from './circuitBreaker.ts';
import { providerHealth } from './providerHealth.ts';
import {
  computeRetryDelayMs,
  DEFAULT_RETRY_POLICY,
  sleepWithAbort,
  type RetryPolicyConfig,
} from './retry.ts';
import { routeCompatibleModels, selectNextFallbackModel } from '../routing/modelRouter.ts';

export interface RecoveryCallbacks {
  onFailover?: (info: { fromModel: string; toModel: string; reason: string }) => void;
  onRetry?: (info: { modelId: string; attempt: number; delayMs: number; reason: string }) => void;
  onToken?: (chunk: string) => void;
}

export interface RecoveryExecutionOptions {
  request: Omit<AdapterGenerateRequest, 'modelId' | 'onToken'>;
  preferredModelId?: string;
  requiredModalities: InputModality[];
  allowHighCost?: boolean;
  retryPolicy?: RetryPolicyConfig;
  registryOverride?: RegisteredModel[];
  breaker?: CircuitBreakerManager;
  invokeAdapter: (req: AdapterGenerateRequest) => Promise<AdapterGenerateResult>;
  callbacks?: RecoveryCallbacks;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface RecoveryExecutionOutcome {
  success: boolean;
  result?: AdapterGenerateResult;
  partialText: string;
  interruptedAfterPartial: boolean;
  failoverUsed: boolean;
  attemptedModels: string[];
  retryAttempts: number;
  error?: ClassifiedError;
}

export async function executeWithReliability(
  opts: RecoveryExecutionOptions,
): Promise<RecoveryExecutionOutcome> {
  const policy = opts.retryPolicy ?? DEFAULT_RETRY_POLICY;
  const breaker = opts.breaker ?? circuitBreaker;
  const sleep = opts.sleepFn ?? sleepWithAbort;
  const startedAt = Date.now();

  const initialRoute = routeCompatibleModels({
    preferredModelId: opts.preferredModelId,
    requiredModalities: opts.requiredModalities,
    allowHighCost: opts.allowHighCost,
    registryOverride: opts.registryOverride,
    breaker,
  });

  if (!initialRoute.primary) {
    return {
      success: false,
      partialText: '',
      interruptedAfterPartial: false,
      failoverUsed: false,
      attemptedModels: [],
      retryAttempts: 0,
      error: {
        category: 'unsupported_modality',
        httpStatus: 503,
        retryable: false,
        fallbackEligible: false,
        skipSameProvider: false,
        userMessage:
          'No configured AI models are currently available for the requested capabilities. Please try again shortly.',
        internalDetail: initialRoute.rejectionReasons.join('; '),
      },
    };
  }

  let currentModel: RegisteredModel | null = initialRoute.primary;
  const attemptedModels: string[] = [];
  const excludedProviders: string[] = [];
  let totalRetries = 0;
  let failoverUsed = false;
  let lastError: ClassifiedError | undefined;

  while (currentModel) {
    const circuitKey = `${currentModel.provider}:${currentModel.id}`;
    if (!breaker.canExecute(circuitKey)) {
      const skippedModel = currentModel;
      const alternate = selectNextFallbackModel({
        failedModel: skippedModel,
        skipSameProvider: false,
        requiredModalities: opts.requiredModalities,
        attemptedModelIds: [...attemptedModels, skippedModel.id],
        excludedProviders,
        allowHighCost: opts.allowHighCost,
        registryOverride: opts.registryOverride,
        breaker,
      });
      if (!alternate) break;
      failoverUsed = true;
      currentModel = alternate;
      continue;
    }

    attemptedModels.push(currentModel.id);

    let attemptForModel = 0;
    let shouldTryFallback = false;

    while (attemptForModel <= policy.maxRetries) {
      if (Date.now() - startedAt > policy.maxRequestDurationMs) {
        lastError = {
          category: 'timeout',
          httpStatus: 504,
          retryable: false,
          fallbackEligible: false,
          skipSameProvider: false,
          userMessage: 'Maximum request duration reached while recovering from provider delays.',
          internalDetail: 'maxRequestDurationMs budget exhausted',
        };
        return {
          success: false,
          partialText: '',
          interruptedAfterPartial: false,
          failoverUsed,
          attemptedModels,
          retryAttempts: totalRetries,
          error: lastError,
        };
      }

      let emittedText = '';
      const callStart = Date.now();

      try {
        const res = await opts.invokeAdapter({
          ...opts.request,
          modelId: currentModel.id,
          timeoutMs: currentModel.timeoutMs,
          onToken: opts.callbacks?.onToken
            ? (chunk) => {
                emittedText += chunk;
                opts.callbacks?.onToken?.(chunk);
              }
            : undefined,
        });

        breaker.recordSuccess(circuitKey);
        providerHealth.recordSuccess(currentModel.id, currentModel.provider, Date.now() - callStart);

        return {
          success: true,
          result: res,
          partialText: emittedText,
          interruptedAfterPartial: false,
          failoverUsed,
          attemptedModels,
          retryAttempts: totalRetries,
        };
      } catch (rawErr) {
        const classified = classifyProviderError(rawErr);
        lastError = classified;

        if (classified.category === 'cancelled') {
          return {
            success: false,
            partialText: emittedText,
            interruptedAfterPartial: emittedText.length > 0,
            failoverUsed,
            attemptedModels,
            retryAttempts: totalRetries,
            error: classified,
          };
        }

        // Critical streaming rule: never restart or append another model after partial output
        if (emittedText.length > 0) {
          providerHealth.recordFailure(
            currentModel.id,
            currentModel.provider,
            classified.httpStatus,
            classified.category,
            classified.category === 'timeout',
          );
          return {
            success: false,
            partialText: emittedText,
            interruptedAfterPartial: true,
            failoverUsed,
            attemptedModels,
            retryAttempts: totalRetries,
            error: {
              ...classified,
              userMessage:
                'The stream was interrupted after partial output. Your partial response has been preserved—you can continue or regenerate safely.',
            },
          };
        }

        const countsTowardBreaker =
          classified.category === 'transient_overload' ||
          classified.category === 'rate_limit' ||
          classified.category === 'timeout' ||
          classified.category === 'server_error';

        breaker.recordFailure(circuitKey, countsTowardBreaker);
        providerHealth.recordFailure(
          currentModel.id,
          currentModel.provider,
          classified.httpStatus,
          classified.category,
          classified.category === 'timeout',
        );

        // Non-retryable client/modality errors fail immediately
        if (!classified.retryable && !classified.fallbackEligible) {
          return {
            success: false,
            partialText: '',
            interruptedAfterPartial: false,
            failoverUsed,
            attemptedModels,
            retryAttempts: totalRetries,
            error: classified,
          };
        }

        // Auth/permission/404: do NOT retry same model; allow fallback to another provider if eligible
        if (!classified.retryable && classified.fallbackEligible) {
          shouldTryFallback = true;
          break;
        }

        // Retryable transient failure
        if (attemptForModel < policy.maxRetries) {
          const delayMs = computeRetryDelayMs(attemptForModel, classified, policy);
          if (Date.now() - startedAt + delayMs > policy.maxRequestDurationMs) {
            shouldTryFallback = true;
            break;
          }
          totalRetries += 1;
          attemptForModel += 1;
          providerHealth.recordRetry(currentModel.id, currentModel.provider);
          opts.callbacks?.onRetry?.({
            modelId: currentModel.id,
            attempt: attemptForModel,
            delayMs,
            reason: classified.userMessage,
          });
          await sleep(delayMs, opts.request.signal);
          continue;
        }

        shouldTryFallback = classified.fallbackEligible;
        break;
      }
    }

    if (!shouldTryFallback) {
      break;
    }

    const nextModel = selectNextFallbackModel({
      failedModel: currentModel,
      skipSameProvider: lastError?.skipSameProvider ?? false,
      requiredModalities: opts.requiredModalities,
      attemptedModelIds: attemptedModels,
      excludedProviders,
      allowHighCost: opts.allowHighCost,
      registryOverride: opts.registryOverride,
      breaker,
    });

    if (!nextModel) {
      break;
    }

    if (lastError?.skipSameProvider && !excludedProviders.includes(currentModel.provider)) {
      excludedProviders.push(currentModel.provider);
    }

    providerHealth.recordFallback(currentModel.id, currentModel.provider);
    failoverUsed = true;
    opts.callbacks?.onFailover?.({
      fromModel: currentModel.id,
      toModel: nextModel.id,
      reason: lastError?.userMessage || 'Primary model temporarily unavailable.',
    });
    currentModel = nextModel;
  }

  return {
    success: false,
    partialText: '',
    interruptedAfterPartial: false,
    failoverUsed,
    attemptedModels,
    retryAttempts: totalRetries,
    error: lastError ?? {
      category: 'transient_overload',
      httpStatus: 503,
      retryable: false,
      fallbackEligible: false,
      skipSameProvider: false,
      userMessage:
        'AI services are temporarily unavailable. Your conversation has been preserved. Please try again shortly.',
      internalDetail: 'All compatible fallback models failed or were unavailable.',
    },
  };
}

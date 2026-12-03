import { getRegisteredModels, type RegisteredModel } from '../models/registry.ts';
import type { InputModality } from '../models/capabilities.ts';
import { circuitBreaker, type CircuitBreakerManager } from '../reliability/circuitBreaker.ts';

export interface RouteSelectionRequest {
  preferredModelId?: string;
  requiredModalities: InputModality[];
  estimatedTokens?: number;
  allowHighCost?: boolean;
  excludeProviders?: string[];
  excludeModelIds?: string[];
  registryOverride?: RegisteredModel[];
  breaker?: CircuitBreakerManager;
}

export interface RouteSelectionResult {
  primary: RegisteredModel | null;
  candidates: RegisteredModel[];
  rejectionReasons: string[];
}

export function isModelCompatible(
  model: RegisteredModel,
  req: RouteSelectionRequest,
): { compatible: boolean; reason?: string } {
  if (model.status === 'unconfigured') {
    return { compatible: false, reason: `${model.id}: not configured` };
  }
  if (model.capabilities.includes('embeddings') || model.capabilities.includes('audio_out')) {
    return { compatible: false, reason: `${model.id}: specialized non-chat model` };
  }
  if (req.excludeProviders?.includes(model.provider)) {
    return { compatible: false, reason: `${model.id}: provider excluded after non-retryable auth/config error` };
  }
  if (req.excludeModelIds?.includes(model.id)) {
    return { compatible: false, reason: `${model.id}: already attempted` };
  }

  for (const mod of req.requiredModalities) {
    if (!model.inputModalities.includes(mod)) {
      return { compatible: false, reason: `${model.id}: missing required ${mod} modality` };
    }
  }

  if (req.estimatedTokens && model.maxContextTokens < req.estimatedTokens) {
    return { compatible: false, reason: `${model.id}: context limit ${model.maxContextTokens} below ${req.estimatedTokens}` };
  }

  if (req.allowHighCost === false && model.costTier === 'high') {
    return { compatible: false, reason: `${model.id}: exceeds configured cost budget` };
  }

  const breaker = req.breaker ?? circuitBreaker;
  const circuitKey = `${model.provider}:${model.id}`;
  if (!breaker.isAvailable(circuitKey)) {
    return { compatible: false, reason: `${model.id}: circuit breaker open` };
  }

  return { compatible: true };
}

export function routeCompatibleModels(req: RouteSelectionRequest): RouteSelectionResult {
  const catalog = req.registryOverride ?? getRegisteredModels();
  const rejectionReasons: string[] = [];
  const compatible: RegisteredModel[] = [];

  for (const model of catalog) {
    const check = isModelCompatible(model, req);
    if (check.compatible) {
      compatible.push(model);
    } else if (check.reason) {
      rejectionReasons.push(check.reason);
    }
  }

  // Sort: preferred model first (if compatible), then cross-provider/fallback priority, then base priority
  compatible.sort((a, b) => {
    if (req.preferredModelId) {
      if (a.id === req.preferredModelId && b.id !== req.preferredModelId) return -1;
      if (b.id === req.preferredModelId && a.id !== req.preferredModelId) return 1;
    }
    if (a.fallbackPriority !== b.fallbackPriority) {
      return a.fallbackPriority - b.fallbackPriority;
    }
    return a.priority - b.priority;
  });

  return {
    primary: compatible[0] ?? null,
    candidates: compatible,
    rejectionReasons,
  };
}

export function selectNextFallbackModel(params: {
  failedModel: RegisteredModel;
  skipSameProvider: boolean;
  requiredModalities: InputModality[];
  attemptedModelIds: string[];
  excludedProviders: string[];
  estimatedTokens?: number;
  allowHighCost?: boolean;
  registryOverride?: RegisteredModel[];
  breaker?: CircuitBreakerManager;
}): RegisteredModel | null {
  const excludedProviders = [...params.excludedProviders];
  if (params.skipSameProvider && !excludedProviders.includes(params.failedModel.provider)) {
    excludedProviders.push(params.failedModel.provider);
  }

  const routed = routeCompatibleModels({
    requiredModalities: params.requiredModalities,
    estimatedTokens: params.estimatedTokens,
    allowHighCost: params.allowHighCost,
    excludeProviders: excludedProviders,
    excludeModelIds: params.attemptedModelIds,
    registryOverride: params.registryOverride,
    breaker: params.breaker,
  });

  // Prefer a different provider first when available, otherwise compatible same-provider alternative
  const crossProvider = routed.candidates.find((c) => c.provider !== params.failedModel.provider);
  return crossProvider ?? routed.primary;
}

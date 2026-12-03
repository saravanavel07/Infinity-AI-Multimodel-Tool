import { circuitBreaker, type CircuitState } from './circuitBreaker.ts';

export interface ModelHealthRecord {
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
  lastFailureAt: string | null;
  circuitState: CircuitState;
  observedStatus: 'healthy' | 'degraded' | 'unavailable';
}

interface InternalMetric {
  modelId: string;
  provider: string;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  retryCount: number;
  fallbackCount: number;
  totalLatencyMs: number;
  lastHttpStatus: number | null;
  lastErrorCategory: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
}

class ProviderHealthTracker {
  private metrics = new Map<string, InternalMetric>();

  private getOrCreate(modelId: string, provider: string): InternalMetric {
    let m = this.metrics.get(modelId);
    if (!m) {
      m = {
        modelId,
        provider,
        totalRequests: 0,
        successCount: 0,
        failureCount: 0,
        timeoutCount: 0,
        retryCount: 0,
        fallbackCount: 0,
        totalLatencyMs: 0,
        lastHttpStatus: null,
        lastErrorCategory: null,
        lastSuccessAt: null,
        lastFailureAt: null,
      };
      this.metrics.set(modelId, m);
    }
    return m;
  }

  recordSuccess(modelId: string, provider: string, latencyMs: number) {
    const m = this.getOrCreate(modelId, provider);
    m.totalRequests += 1;
    m.successCount += 1;
    m.totalLatencyMs += latencyMs;
    m.lastHttpStatus = 200;
    m.lastErrorCategory = null;
    m.lastSuccessAt = new Date().toISOString();
  }

  recordFailure(
    modelId: string,
    provider: string,
    httpStatus: number,
    category: string,
    isTimeout = false,
  ) {
    const m = this.getOrCreate(modelId, provider);
    m.totalRequests += 1;
    m.failureCount += 1;
    if (isTimeout) m.timeoutCount += 1;
    m.lastHttpStatus = httpStatus;
    m.lastErrorCategory = category;
    m.lastFailureAt = new Date().toISOString();
  }

  recordRetry(modelId: string, provider: string) {
    const m = this.getOrCreate(modelId, provider);
    m.retryCount += 1;
  }

  recordFallback(fromModelId: string, provider: string) {
    const m = this.getOrCreate(fromModelId, provider);
    m.fallbackCount += 1;
  }

  getRecord(modelId: string, provider: string): ModelHealthRecord {
    const m = this.getOrCreate(modelId, provider);
    const circuitKey = `${provider}:${modelId}`;
    const circuitState = circuitBreaker.getState(circuitKey);
    const successRate =
      m.totalRequests > 0 ? Math.round((m.successCount / m.totalRequests) * 100) : 100;
    const avgLatencyMs =
      m.successCount > 0 ? Math.round(m.totalLatencyMs / m.successCount) : 0;

    let observedStatus: 'healthy' | 'degraded' | 'unavailable' = 'healthy';
    if (circuitState === 'OPEN') observedStatus = 'unavailable';
    else if (
      circuitState === 'HALF_OPEN' ||
      (m.lastHttpStatus !== null && m.lastHttpStatus >= 400 && (!m.lastSuccessAt || (m.lastFailureAt && m.lastFailureAt > m.lastSuccessAt)))
    ) {
      observedStatus = 'degraded';
    }

    return {
      modelId: m.modelId,
      provider: m.provider,
      totalRequests: m.totalRequests,
      successCount: m.successCount,
      failureCount: m.failureCount,
      timeoutCount: m.timeoutCount,
      retryCount: m.retryCount,
      fallbackCount: m.fallbackCount,
      successRate,
      avgLatencyMs,
      lastHttpStatus: m.lastHttpStatus,
      lastErrorCategory: m.lastErrorCategory,
      lastSuccessAt: m.lastSuccessAt,
      lastFailureAt: m.lastFailureAt,
      circuitState,
      observedStatus,
    };
  }

  listAll(): ModelHealthRecord[] {
    return Array.from(this.metrics.values()).map((m) => this.getRecord(m.modelId, m.provider));
  }

  reset(): void {
    this.metrics.clear();
  }
}

export const providerHealth = new ProviderHealthTracker();

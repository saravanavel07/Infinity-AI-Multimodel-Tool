import type { ClassifiedError } from './errorClassifier.ts';

export interface RetryPolicyConfig {
  maxRetries: number;
  baseDelaysMs: number[];
  jitterRatio: number;
  maxRequestDurationMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicyConfig = {
  maxRetries: Number(process.env.AI_MAX_RETRIES || 2),
  baseDelaysMs: [1000, 2000, 4000],
  jitterRatio: 0.2,
  maxRequestDurationMs: Number(process.env.AI_MAX_DURATION_MS || 45_000),
};

export function computeRetryDelayMs(
  attemptIndex: number,
  classified: ClassifiedError,
  policy: RetryPolicyConfig = DEFAULT_RETRY_POLICY,
  randomFn: () => number = Math.random,
): number {
  const base =
    classified.retryAfterMs !== undefined
      ? Math.min(classified.retryAfterMs, 10_000)
      : policy.baseDelaysMs[Math.min(attemptIndex, policy.baseDelaysMs.length - 1)] ?? 4000;

  const jitterSpan = base * policy.jitterRatio;
  const jitter = (randomFn() * 2 - 1) * jitterSpan;
  return Math.max(50, Math.round(base + jitter));
}

export async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    const err = new Error('Cancelled by client');
    err.name = 'AbortError';
    throw err;
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Cancelled by client');
      err.name = 'AbortError';
      reject(err);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerConfig {
  failureThreshold: number;
  recoveryTimeoutMs: number;
}

interface BreakerEntry {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  halfOpenProbeInFlight: boolean;
}

export class CircuitBreakerManager {
  private entries = new Map<string, BreakerEntry>();
  private config: CircuitBreakerConfig;
  private nowFn: () => number;

  constructor(config?: Partial<CircuitBreakerConfig>, nowFn: () => number = () => Date.now()) {
    this.config = {
      failureThreshold: config?.failureThreshold ?? 3,
      recoveryTimeoutMs: config?.recoveryTimeoutMs ?? 30_000,
    };
    this.nowFn = nowFn;
  }

  private getOrCreate(key: string): BreakerEntry {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        state: 'CLOSED',
        consecutiveFailures: 0,
        openedAt: null,
        halfOpenProbeInFlight: false,
      };
      this.entries.set(key, entry);
    }
    return entry;
  }

  getState(key: string): CircuitState {
    const entry = this.getOrCreate(key);
    if (entry.state === 'OPEN' && entry.openedAt !== null) {
      if (this.nowFn() - entry.openedAt >= this.config.recoveryTimeoutMs) {
        entry.state = 'HALF_OPEN';
        entry.halfOpenProbeInFlight = false;
      }
    }
    return entry.state;
  }

  isAvailable(key: string): boolean {
    const state = this.getState(key);
    const entry = this.getOrCreate(key);
    if (state === 'CLOSED') return true;
    if (state === 'OPEN') return false;
    return !entry.halfOpenProbeInFlight;
  }

  canExecute(key: string): boolean {
    const state = this.getState(key);
    const entry = this.getOrCreate(key);
    if (state === 'CLOSED') return true;
    if (state === 'OPEN') return false;
    // HALF_OPEN: allow only one probe at a time
    if (entry.halfOpenProbeInFlight) return false;
    entry.halfOpenProbeInFlight = true;
    return true;
  }

  recordSuccess(key: string): void {
    const entry = this.getOrCreate(key);
    entry.state = 'CLOSED';
    entry.consecutiveFailures = 0;
    entry.openedAt = null;
    entry.halfOpenProbeInFlight = false;
  }

  recordFailure(key: string, countsTowardCircuit = true): CircuitState {
    const entry = this.getOrCreate(key);
    entry.halfOpenProbeInFlight = false;
    if (!countsTowardCircuit) {
      return entry.state;
    }

    if (entry.state === 'HALF_OPEN') {
      entry.state = 'OPEN';
      entry.openedAt = this.nowFn();
      entry.consecutiveFailures = this.config.failureThreshold;
      return entry.state;
    }

    entry.consecutiveFailures += 1;
    if (entry.consecutiveFailures >= this.config.failureThreshold) {
      entry.state = 'OPEN';
      entry.openedAt = this.nowFn();
    }
    return entry.state;
  }

  snapshot(): Record<string, { state: CircuitState; consecutiveFailures: number; openedAt: number | null }> {
    const out: Record<string, { state: CircuitState; consecutiveFailures: number; openedAt: number | null }> = {};
    for (const key of this.entries.keys()) {
      const state = this.getState(key);
      const entry = this.getOrCreate(key);
      out[key] = {
        state,
        consecutiveFailures: entry.consecutiveFailures,
        openedAt: entry.openedAt,
      };
    }
    return out;
  }

  reset(key?: string): void {
    if (key) this.entries.delete(key);
    else this.entries.clear();
  }
}

export const circuitBreaker = new CircuitBreakerManager({
  failureThreshold: Number(process.env.CIRCUIT_FAILURE_THRESHOLD || 3),
  recoveryTimeoutMs: Number(process.env.CIRCUIT_RECOVERY_MS || 30_000),
});

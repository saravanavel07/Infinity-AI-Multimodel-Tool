import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Play, RefreshCw } from 'lucide-react';
import { infinityApi } from '../services/api';
import type { AnalyticsResponse, RegisteredModel } from '../types/infinity';

interface ProviderHealthRow {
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
}

interface AnalyticsProps {
  analytics: AnalyticsResponse | null;
  models: RegisteredModel[];
  onRefresh: () => void;
}

export const Analytics: React.FC<AnalyticsProps> = ({ analytics, models, onRefresh }) => {
  const [evalQuery, setEvalQuery] = useState(
    'Summarize how LangGraph conditional edges and validation nodes prevent incomplete responses.',
  );
  const [evalModel, setEvalModel] = useState('gemini-3.1-flash-lite');
  const [runningEval, setRunningEval] = useState(false);
  const [evalResult, setEvalResult] = useState<{
    preview: string;
    latencyMs: number;
    agentUsed: string;
    groundedness: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [providerModels, setProviderModels] = useState<RegisteredModel[]>(Array.isArray(models) ? models : []);
  const [observedHealth, setObservedHealth] = useState<ProviderHealthRow[]>([]);
  const [loadingHealth, setLoadingHealth] = useState(false);

  const loadProviderHealth = useCallback(async () => {
    setLoadingHealth(true);
    try {
      const res = await infinityApi.getProviderHealth();
      if (Array.isArray(res?.models)) setProviderModels(res.models);
      if (Array.isArray(res?.observedHealth)) setObservedHealth(res.observedHealth);
    } catch {
      // Fall back to models prop on transient fetch error
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    setProviderModels(Array.isArray(models) ? models : []);
  }, [models]);

  useEffect(() => {
    void loadProviderHealth();
  }, [loadProviderHealth]);

  const handleRunEval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evalQuery.trim()) return;
    setRunningEval(true);
    setError(null);
    try {
      const res = await infinityApi.runEvaluation(evalQuery, evalModel);
      setEvalResult({
        preview: res.responsePreview,
        latencyMs: res.evaluation.latencyMs,
        agentUsed: res.evaluation.agentUsed,
        groundedness: res.evaluation.groundedness,
      });
      onRefresh();
      void loadProviderHealth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation failed.');
      void loadProviderHealth();
    } finally {
      setRunningEval(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#397BFF]" />
          <h1 className="text-lg font-semibold text-[#F4F6FA]">Evaluation Suite & Observability</h1>
        </div>
        <p className="mt-1 text-xs text-[#A6B2C5]">
          Monitor real-time provider health, circuit breaker states, failover telemetry, validation pass rates, and audit trails.
        </p>
      </div>

      {/* Live Provider & Model Health Monitoring */}
      <section className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#F4F6FA]">Provider & Model Health</h2>
            <p className="mt-0.5 text-xs text-[#A6B2C5]">
              Observed availability, circuit breaker state, retry/fallback counts, and average latency across registered models.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadProviderHealth()}
            disabled={loadingHealth}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#25344A] bg-[#101A2B] px-3 py-1.5 text-xs font-medium text-[#F4F6FA] hover:border-[#397BFF] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingHealth ? 'animate-spin' : ''}`} />
            <span>Refresh Health</span>
          </button>
        </div>

        <div className="overflow-x-auto rounded-md border border-[#25344A] bg-[#101A2B]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#25344A] bg-[#071426] text-[#A6B2C5]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Model</th>
                <th className="px-4 py-2.5 font-medium">Provider</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Circuit</th>
                <th className="px-4 py-2.5 text-right font-medium">Success Rate</th>
                <th className="px-4 py-2.5 text-right font-medium">Fail / Timeout</th>
                <th className="px-4 py-2.5 text-right font-medium">Retry / Fallback</th>
                <th className="px-4 py-2.5 text-right font-medium">Avg Latency</th>
                <th className="px-4 py-2.5 text-right font-medium">Last HTTP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#25344A]">
              {providerModels.map((m) => {
                const obs = observedHealth.find((o) => o.modelId === m.id);
                const circuitState = obs?.circuitState || m.health?.circuitState || 'CLOSED';
                const statusColor =
                  m.status === 'available'
                    ? 'text-emerald-400'
                    : m.status === 'degraded'
                      ? 'text-amber-300'
                      : m.status === 'circuit_open'
                        ? 'text-red-300'
                        : 'text-[#A6B2C5]';
                const statusText =
                  m.status === 'available'
                    ? 'Available'
                    : m.status === 'degraded'
                      ? 'Degraded'
                      : m.status === 'circuit_open'
                        ? 'Circuit Open'
                        : 'Unconfigured';
                return (
                  <tr key={m.id} className="hover:bg-[#071426]/60">
                    <td className="px-4 py-2.5 font-medium text-[#F4F6FA]">{m.label}</td>
                    <td className="px-4 py-2.5 uppercase text-[#A6B2C5]">{m.provider}</td>
                    <td className={`px-4 py-2.5 font-medium ${statusColor}`}>{statusText}</td>
                    <td className="px-4 py-2.5 font-mono text-[#A6B2C5]">{circuitState}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#F4F6FA] tabular-nums">
                      {obs ? `${obs.successRate}%` : m.health ? `${m.health.successRate}%` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#A6B2C5] tabular-nums">
                      {obs ? `${obs.failureCount} / ${obs.timeoutCount}` : '0 / 0'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#A6B2C5] tabular-nums">
                      {obs ? `${obs.retryCount} / ${obs.fallbackCount}` : '0 / 0'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#F4F6FA] tabular-nums">
                      {obs && obs.avgLatencyMs > 0
                        ? `${obs.avgLatencyMs} ms`
                        : m.health && m.health.avgLatencyMs > 0
                          ? `${m.health.avgLatencyMs} ms`
                          : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#A6B2C5] tabular-nums">
                      {obs?.lastHttpStatus ?? m.health?.lastHttpStatus ?? '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Evaluation Runner */}
      <form onSubmit={handleRunEval} className="space-y-3 rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
        <h2 className="text-sm font-semibold text-[#F4F6FA]">Run Live Pipeline Evaluation</h2>
        <div className="flex flex-col gap-3 md:flex-row">
          <input
            type="text"
            value={evalQuery}
            onChange={(e) => setEvalQuery(e.target.value)}
            className="flex-1 rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] focus:border-[#397BFF] focus:outline-none"
          />
          <select
            value={evalModel}
            onChange={(e) => setEvalModel(e.target.value)}
            className="rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-xs text-[#F4F6FA] focus:border-[#397BFF] focus:outline-none"
          >
            {providerModels
              .filter(
                (m) =>
                  (m.status === 'available' || m.status === 'degraded') &&
                  !m.capabilities.includes('embeddings') &&
                  !m.capabilities.includes('audio_out'),
              )
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
          </select>
          <button
            type="submit"
            disabled={runningEval}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#397BFF] px-4 py-2 text-xs font-medium text-[#F4F6FA] hover:bg-[#2F6CE5] disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{runningEval ? 'Evaluating...' : 'Run Benchmark'}</span>
          </button>
        </div>

        {error && <p className="text-xs text-red-300">{error}</p>}

        {evalResult && (
          <div className="rounded-md border border-[#25344A] bg-[#101A2B] p-4 text-xs">
            <p className="mb-2 text-[#A6B2C5]">
              Agent: <strong className="text-[#F4F6FA]">{evalResult.agentUsed}</strong> · Latency:{' '}
              <strong className="font-mono text-[#F4F6FA] tabular-nums">{evalResult.latencyMs}ms</strong> · Grounding:{' '}
              <strong className="text-[#F4F6FA]">{evalResult.groundedness}</strong>
            </p>
            <p className="whitespace-pre-wrap leading-relaxed text-[#F4F6FA]/90">{evalResult.preview}</p>
          </div>
        )}
      </form>

      {/* Evaluation History Table */}
      <section className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
        <h2 className="mb-3 text-sm font-semibold text-[#F4F6FA]">Recent Workflow Evaluations</h2>
        {!analytics || analytics.recentEvaluations.length === 0 ? (
          <p className="text-xs text-[#A6B2C5]">
            No workflow runs recorded yet. Send a chat message or run a benchmark above to record real latency and validation metrics.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-[#25344A] bg-[#101A2B]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#25344A] bg-[#071426] text-[#A6B2C5]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Query</th>
                  <th className="px-4 py-2.5 font-medium">Intent</th>
                  <th className="px-4 py-2.5 font-medium">Agent</th>
                  <th className="px-4 py-2.5 font-medium">Grounding</th>
                  <th className="px-4 py-2.5 font-medium">Validation</th>
                  <th className="px-4 py-2.5 text-right font-medium">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#25344A]">
                {analytics.recentEvaluations.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#071426]/60">
                    <td className="max-w-xs truncate px-4 py-2.5 text-[#F4F6FA]">{ev.query}</td>
                    <td className="px-4 py-2.5 text-[#A6B2C5]">{ev.intent}</td>
                    <td className="px-4 py-2.5 text-[#A6B2C5]">{ev.agentUsed}</td>
                    <td className="px-4 py-2.5 text-[#A6B2C5]">{ev.groundedness}</td>
                    <td className="px-4 py-2.5">
                      <span className={ev.validationPassed ? 'text-emerald-400' : 'text-amber-400'}>
                        {ev.validationPassed ? 'Passed' : 'Retried'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#F4F6FA] tabular-nums">
                      {ev.latencyMs} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Audit Log */}
      <section className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
        <h2 className="mb-3 text-sm font-semibold text-[#F4F6FA]">Security & Resource Audit Log</h2>
        {!analytics || analytics.auditLogs.length === 0 ? (
          <p className="text-xs text-[#A6B2C5]">No audit events recorded in this session.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-[#25344A] bg-[#101A2B]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#25344A] bg-[#071426] text-[#A6B2C5]">
                <tr>
                  <th className="px-4 py-2 font-medium">Timestamp</th>
                  <th className="px-4 py-2 font-medium">Action</th>
                  <th className="px-4 py-2 font-medium">Resource</th>
                  <th className="px-4 py-2 font-medium">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#25344A]">
                {analytics.auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2 font-mono text-[#A6B2C5] tabular-nums">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="px-4 py-2 font-mono text-[#F4F6FA]">{log.action}</td>
                    <td className="px-4 py-2 text-[#A6B2C5]">{log.resource}</td>
                    <td className="px-4 py-2 capitalize text-[#A6B2C5]">{log.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  GitBranch,
  Play,
  Scale,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { infinityApi } from '../services/api';
import type { ApprovalItem, RegisteredModel } from '../types/infinity';
import { MarkdownRenderer } from '../components/chat/MarkdownRenderer';

interface AgentsAndToolsProps {
  models: RegisteredModel[];
  onLaunchModule: (prompt: string, agent: string) => void;
}

export const AgentsAndTools: React.FC<AgentsAndToolsProps> = ({ models, onLaunchModule }) => {
  const [activeTool, setActiveTool] = useState<'catalog' | 'sandbox' | 'compare' | 'approvals'>('catalog');

  // Sandbox state
  const [code, setCode] = useState(
    `const readings = [42, 48, 51, 47, 56, 62, 59];\nconst mean = readings.reduce((a, b) => a + b, 0) / readings.length;\nconsole.log('Sample count:', readings.length);\nNumber(mean.toFixed(2));`,
  );
  const [sandboxOut, setSandboxOut] = useState<{
    success: boolean;
    output: string;
    logs: string[];
    durationMs: number;
    error?: string;
  } | null>(null);
  const [runningCode, setRunningCode] = useState(false);

  // Model comparison state
  const safeModels = Array.isArray(models) ? models : [];
  const availableModels = safeModels.filter(
    (m) =>
      (m.status === 'available' || m.status === 'degraded') &&
      !m.capabilities?.includes('embeddings') &&
      !m.capabilities?.includes('audio_out'),
  );
  const [comparePrompt, setComparePrompt] = useState(
    'Explain three concrete trade-offs between eventual consistency and strong consistency in distributed databases.',
  );
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  const [comparisons, setComparisons] = useState<
    Array<{
      modelId: string;
      status: 'ok' | 'error';
      latencyMs: number;
      text: string;
      charCount: number;
      error?: string;
    }>
  >([]);
  const [comparing, setComparing] = useState(false);

  // Approvals state
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [approvalDesc, setApprovalDesc] = useState('');

  const loadApprovals = async () => {
    try {
      const res = await infinityApi.listApprovals();
      setApprovals(res.approvals);
    } catch {
      // Ignore load error
    }
  };

  useEffect(() => {
    if (activeTool === 'approvals') {
      void loadApprovals();
    }
  }, [activeTool]);

  const handleRunSandbox = async () => {
    setRunningCode(true);
    try {
      const res = await infinityApi.runSandboxJs(code);
      setSandboxOut(res);
    } catch (err) {
      setSandboxOut({
        success: false,
        output: '',
        logs: [],
        durationMs: 0,
        error: err instanceof Error ? err.message : 'Execution failed',
      });
    } finally {
      setRunningCode(false);
    }
  };

  const handleCompare = async () => {
    if (!comparePrompt.trim() || selectedCompareIds.length === 0) return;
    setComparing(true);
    try {
      const res = await infinityApi.compareModels(comparePrompt, selectedCompareIds);
      setComparisons(res.comparisons);
    } finally {
      setComparing(false);
    }
  };

  const handleCreateApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvalDesc.trim()) return;
    await infinityApi.createApproval('clear_long_term_memory', approvalDesc.trim());
    setApprovalDesc('');
    await loadApprovals();
  };

  const handleDecideApproval = async (id: string, decision: 'approved' | 'rejected') => {
    await infinityApi.decideApproval(id, decision);
    await loadApprovals();
  };

  const applicationModules = [
    { name: 'AI Research Assistant', desc: 'Synthesizes retrieved context and grounded web citations.', agent: 'research', prompt: 'Conduct a structured research briefing on:' },
    { name: 'AI Coding Assistant', desc: 'Generates modular TypeScript/Python code with security reviews.', agent: 'coding', prompt: 'Design and implement a production-ready module for:' },
    { name: 'PDF Intelligence', desc: 'Native PDF reading, clause extraction, and document Q&A.', agent: 'document', prompt: 'Analyze the attached PDF and summarize key sections, risks, and action items.' },
    { name: 'Image Understanding', desc: 'Visual inspection of diagrams, screenshots, and documents.', agent: 'multimodal', prompt: 'Inspect the attached image and extract all structured data and observations.' },
    { name: 'Voice Intelligence', desc: 'Audio transcription via Gemini Transcribe and WAV TTS synthesis.', agent: 'multimodal', prompt: 'Transcribe the attached audio recording and extract action items.' },
    { name: 'Video Analysis', desc: 'Multimodal video frame & event understanding pipeline.', agent: 'multimodal', prompt: 'Summarize the key scenes and spoken/visual events in the uploaded video.' },
    { name: 'Data Intelligence', desc: 'CSV profiling, summary statistics, and inline SVG charts.', agent: 'data_analysis', prompt: 'Profile the uploaded CSV dataset and highlight anomalies and trends.' },
    { name: 'Autonomous Workflow Automation', desc: 'Multi-stage LangGraph conditional routing and checkpointing.', agent: 'workflow', prompt: 'Decompose and execute this multi-step workflow:' },
    { name: 'AI Knowledge Base', desc: 'User-isolated long-term vector store using Gemini embeddings.', agent: 'research', prompt: 'Query my stored knowledge base and synthesize findings on:' },
    { name: 'Multi-Agent Collaboration', desc: 'Coordinates sub-agent extraction before executive synthesis.', agent: 'workflow', prompt: 'Coordinate research, analysis, and synthesis to deliver an executive brief on:' },
    { name: 'AI Model Comparison', desc: 'Side-by-side latency and response quality benchmark across models.', agent: 'compare', prompt: '' },
    { name: 'AI Document Generation', desc: 'Structured executive specs, RFCs, and Markdown reports.', agent: 'document', prompt: 'Draft a comprehensive technical specification document for:' },
    { name: 'RAG Knowledge Retrieval', desc: 'Semantic vector similarity lookup grounded in uploaded assets.', agent: 'research', prompt: 'Retrieve relevant context from my knowledge base to answer:' },
    { name: 'Code Debugging', desc: 'Root-cause trace analysis and controlled JS sandbox verification.', agent: 'coding', prompt: 'Debug the following stack trace or snippet and explain the root cause:' },
    { name: 'AI Productivity Assistant', desc: 'Action item extraction, concise summaries, and planning.', agent: 'auto', prompt: 'Turn these notes into a prioritized execution plan with owners and milestones:' },
  ];

  const graphStages = [
    'START',
    'Input Processing',
    'Intent Detection',
    'Context Retrieval',
    'Model Selection',
    'Task Planning',
    'Conditional Agent Node',
    'Response Validation',
    'Final Response',
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header & Tool Tabs */}
      <div className="flex flex-col justify-between gap-4 rounded-lg border border-[#25344A] bg-[#0B1930] p-5 md:flex-row md:items-center">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F6FA]">Agents, Applications & Orchestration Studio</h1>
          <p className="mt-1 text-xs text-[#A6B2C5]">
            15 integrated intelligence modules, controlled VM code sandbox, side-by-side model comparison, and human approval queue.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#25344A] bg-[#080B12] p-1 shrink-0">
          {[
            { id: 'catalog', label: 'Applications (15)' },
            { id: 'sandbox', label: 'Code Sandbox' },
            { id: 'compare', label: 'Model Compare' },
            { id: 'approvals', label: 'Human Approvals' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTool(t.id as typeof activeTool)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTool === t.id ? 'bg-[#101A2B] text-[#F4F6FA]' : 'text-[#A6B2C5] hover:text-[#F4F6FA]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* LangGraph Architecture Pipeline */}
      <section className="rounded-lg border border-[#25344A] bg-[#0B1930] p-4">
        <div className="mb-3 flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-[#397BFF]" />
          <h2 className="text-xs font-semibold text-[#F4F6FA]">LangGraph StateGraph Pipeline</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {graphStages.map((stage, i) => (
            <React.Fragment key={stage}>
              <span className="rounded border border-[#25344A] bg-[#101A2B] px-2.5 py-1 text-[#F4F6FA]">
                {stage}
              </span>
              {i < graphStages.length - 1 && <span className="text-[#A6B2C5]">→</span>}
            </React.Fragment>
          ))}
        </div>
      </section>

      {activeTool === 'catalog' && (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {applicationModules.map((mod) => (
            <div
              key={mod.name}
              className="flex flex-col justify-between rounded-lg border border-[#25344A] bg-[#101A2B] p-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#F4F6FA]">{mod.name}</h3>
                  <span className="text-xs text-[#397BFF]">Active</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#A6B2C5]">{mod.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (mod.agent === 'compare') {
                    setActiveTool('compare');
                  } else {
                    onLaunchModule(mod.prompt, mod.agent);
                  }
                }}
                className="mt-4 w-full rounded-md border border-[#25344A] bg-[#0B1930] px-3 py-1.5 text-xs font-medium text-[#F4F6FA] transition-colors hover:border-[#397BFF]"
              >
                {mod.agent === 'compare' ? 'Open Model Comparison' : 'Launch in Workspace'}
              </button>
            </div>
          ))}
        </section>
      )}

      {activeTool === 'sandbox' && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-3 rounded-lg border border-[#25344A] bg-[#0B1930] p-5 lg:col-span-7">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-[#397BFF]" />
                <h2 className="text-sm font-semibold text-[#F4F6FA]">Controlled JavaScript VM Sandbox</h2>
              </div>
              <button
                type="button"
                onClick={handleRunSandbox}
                disabled={runningCode}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#397BFF] px-3.5 py-1.5 text-xs font-medium text-[#F4F6FA] hover:bg-[#2F6CE5] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{runningCode ? 'Running...' : 'Execute (800ms limit)'}</span>
              </button>
            </div>
            <p className="text-xs text-[#A6B2C5]">
              Executes isolated inside Node VM with zero filesystem, network, or process access.
            </p>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={11}
              spellCheck={false}
              className="w-full rounded-md border border-[#25344A] bg-[#080B12] p-3 font-mono text-xs text-[#F4F6FA] focus:border-[#397BFF] focus:outline-none"
            />
          </div>

          <div className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5 lg:col-span-5">
            <h3 className="text-sm font-semibold text-[#F4F6FA]">Sandbox Output</h3>
            {!sandboxOut ? (
              <p className="mt-3 text-xs text-[#A6B2C5]">Execute code to inspect stdout logs and return values.</p>
            ) : (
              <div className="mt-3 space-y-3 text-xs">
                <p className={sandboxOut.success ? 'text-emerald-400' : 'text-red-300'}>
                  {sandboxOut.success ? 'Execution succeeded' : 'Execution blocked / failed'} ·{' '}
                  <span className="tabular-nums">{sandboxOut.durationMs}ms</span>
                </p>
                {sandboxOut.error && (
                  <pre className="rounded border border-red-500/40 bg-red-950/30 p-3 font-mono text-red-200 whitespace-pre-wrap">
                    {sandboxOut.error}
                  </pre>
                )}
                {sandboxOut.logs.length > 0 && (
                  <div>
                    <p className="mb-1 text-[#A6B2C5]">Console Output</p>
                    <pre className="rounded border border-[#25344A] bg-[#080B12] p-3 font-mono text-[#F4F6FA] whitespace-pre-wrap">
                      {sandboxOut.logs.join('\n')}
                    </pre>
                  </div>
                )}
                {sandboxOut.output && (
                  <div>
                    <p className="mb-1 text-[#A6B2C5]">Return Value</p>
                    <pre className="rounded border border-[#25344A] bg-[#080B12] p-3 font-mono text-[#397BFF] whitespace-pre-wrap">
                      {sandboxOut.output}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {activeTool === 'compare' && (
        <section className="space-y-4 rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-[#397BFF]" />
            <h2 className="text-sm font-semibold text-[#F4F6FA]">Side-by-Side AI Model Comparison</h2>
          </div>
          <div className="space-y-3">
            <textarea
              value={comparePrompt}
              onChange={(e) => setComparePrompt(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-[#25344A] bg-[#080B12] p-3 text-sm text-[#F4F6FA] focus:border-[#397BFF] focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-3 text-xs text-[#A6B2C5]">
                {availableModels.map((m) => {
                  const checked = selectedCompareIds.includes(m.id);
                  return (
                    <label key={m.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked && selectedCompareIds.length < 3) {
                            setSelectedCompareIds((prev) => [...prev, m.id]);
                          } else if (!e.target.checked && selectedCompareIds.length > 1) {
                            setSelectedCompareIds((prev) => prev.filter((id) => id !== m.id));
                          }
                        }}
                      />
                      <span className="text-[#F4F6FA]">{m.label}</span>
                    </label>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={handleCompare}
                disabled={comparing}
                className="rounded-md bg-[#397BFF] px-4 py-2 text-xs font-medium text-[#F4F6FA] hover:bg-[#2F6CE5] disabled:opacity-50"
              >
                {comparing ? 'Comparing Models...' : 'Run Model Comparison'}
              </button>
            </div>
          </div>

          {comparisons.length > 0 && (
            <div className="grid grid-cols-1 gap-4 pt-2 lg:grid-cols-2">
              {comparisons.map((c) => (
                <div key={c.modelId} className="rounded-md border border-[#25344A] bg-[#101A2B] p-4">
                  <div className="mb-3 flex items-center justify-between border-b border-[#25344A] pb-2 text-xs">
                    <span className="font-semibold text-[#F4F6FA]">{c.modelId}</span>
                    <span className="font-mono text-[#A6B2C5] tabular-nums">
                      {c.latencyMs}ms · {c.charCount} chars
                    </span>
                  </div>
                  {c.status === 'ok' ? (
                    <MarkdownRenderer content={c.text} />
                  ) : (
                    <p className="text-xs text-red-300">{c.error}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTool === 'approvals' && (
        <section className="space-y-4 rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[#397BFF]" />
            <h2 className="text-sm font-semibold text-[#F4F6FA]">Human-in-the-Loop Approval Gate</h2>
          </div>
          <p className="text-xs text-[#A6B2C5]">
            Consequential state mutations (such as clearing long-term vector memory) require explicit human confirmation before execution.
          </p>

          <form onSubmit={handleCreateApproval} className="flex gap-2">
            <input
              type="text"
              value={approvalDesc}
              onChange={(e) => setApprovalDesc(e.target.value)}
              placeholder="Request approval to purge long-term workspace memory..."
              className="flex-1 rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/50 focus:border-[#397BFF] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md border border-[#25344A] bg-[#101A2B] px-4 py-2 text-xs font-medium text-[#F4F6FA] hover:border-[#397BFF] whitespace-nowrap"
            >
              Queue Action
            </button>
          </form>

          {approvals.length === 0 ? (
            <p className="text-xs text-[#A6B2C5]">No pending or historical approval requests.</p>
          ) : (
            <div className="divide-y divide-[#25344A] rounded-md border border-[#25344A] bg-[#101A2B]">
              {approvals.map((app) => (
                <div key={app.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
                  <div>
                    <p className="font-medium text-[#F4F6FA]">{app.description}</p>
                    <p className="mt-0.5 text-[#A6B2C5]">
                      {app.actionType} · {app.status} · {new Date(app.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {app.status === 'pending' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDecideApproval(app.id, 'approved')}
                        className="inline-flex items-center gap-1 rounded bg-[#397BFF] px-3 py-1.5 font-medium text-[#F4F6FA] hover:bg-[#2F6CE5]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecideApproval(app.id, 'rejected')}
                        className="inline-flex items-center gap-1 rounded border border-[#25344A] bg-[#080B12] px-3 py-1.5 font-medium text-red-300 hover:border-red-400"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

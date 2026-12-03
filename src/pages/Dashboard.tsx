import React from 'react';
import {
  ArrowRight,
  AudioLines,
  Bot,
  Code2,
  Database,
  FileText,
  Image as ImageIcon,
  MessageSquarePlus,
  Search,
  Table2,
  Video,
} from 'lucide-react';
import type {
  AnalyticsResponse,
  ConversationSummary,
  ModalityAvailability,
  RegisteredModel,
} from '../types/infinity';

interface DashboardProps {
  userName: string;
  conversations: ConversationSummary[];
  models: RegisteredModel[];
  modalities: ModalityAvailability | null;
  analytics: AnalyticsResponse | null;
  onNewConversation: (starterPrompt?: string, agent?: string) => void;
  onOpenConversation: (id: string) => void;
  onNavigate: (tab: 'dashboard' | 'workspace' | 'agents' | 'memory' | 'analytics') => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  userName,
  conversations,
  models,
  modalities,
  analytics,
  onNewConversation,
  onOpenConversation,
  onNavigate,
}) => {
  const safeModels = Array.isArray(models) ? models : [];
  const activeModels = safeModels.filter((m) => m.status === 'available' || m.status === 'degraded');

  const modalityItems = [
    { label: 'Text & Reasoning', active: modalities?.text ?? false, icon: MessageSquarePlus, agent: 'auto', prompt: '' },
    { label: 'Image Vision', active: modalities?.vision ?? false, icon: ImageIcon, agent: 'multimodal', prompt: 'Inspect an uploaded image and summarize key technical details.' },
    { label: 'PDF & Documents', active: modalities?.pdf ?? false, icon: FileText, agent: 'document', prompt: 'Analyze an uploaded PDF document and extract key findings.' },
    { label: 'Audio & Speech', active: modalities?.audioTranscription ?? false, icon: AudioLines, agent: 'multimodal', prompt: 'Transcribe audio input and summarize action items.' },
    { label: 'Video Pipeline', active: modalities?.videoUnderstanding ?? false, icon: Video, agent: 'multimodal', prompt: 'Analyze uploaded video content for scene and event summaries.' },
    { label: 'Code Sandbox', active: modalities?.codeSandbox ?? false, icon: Code2, agent: 'coding', prompt: 'Review and test a TypeScript or JavaScript module.' },
    { label: 'CSV Analytics', active: modalities?.csvAnalytics ?? false, icon: Table2, agent: 'data_analysis', prompt: 'Profile an uploaded CSV dataset and highlight statistical anomalies.' },
    { label: 'Web Grounding', active: modalities?.webGrounding ?? false, icon: Search, agent: 'research', prompt: 'Research a topic using grounded web citations and memory context.' },
  ];

  const agentWorkflows = [
    { name: 'Research Agent', role: 'Evidence synthesis, vector lookup, and grounded web citations', route: 'research' },
    { name: 'Coding Agent', role: 'Code generation, root-cause debugging, and sandboxed JS evaluation', route: 'coding' },
    { name: 'Data Analysis Agent', role: 'CSV profiling, distribution statistics, and SVG chart rendering', route: 'data_analysis' },
    { name: 'Document Agent', role: 'PDF parsing, structured extraction, and document Q&A', route: 'document' },
    { name: 'Multimodal Agent', role: 'Image inspection, speech transcription, and video analysis', route: 'multimodal' },
    { name: 'Workflow Agent', role: 'Multi-agent task decomposition, coordination, and validation', route: 'workflow' },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Welcome & Primary Action */}
      <section className="flex flex-col justify-between gap-4 rounded-lg border border-[#25344A] bg-[#0B1930] p-6 md:flex-row md:items-center">
        <div>
          <p className="text-xs font-medium text-[#A6B2C5]">
            INFINITY AI Workspace · {activeModels.length} Active Model{activeModels.length === 1 ? '' : 's'}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-[#F4F6FA]">
            Welcome back, {userName}
          </h1>
          <p className="mt-1 text-sm text-[#A6B2C5]">
            Launch a multimodal reasoning session powered by LangGraph orchestration and persistent vector memory.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNewConversation()}
            className="inline-flex items-center gap-2 rounded-md bg-[#397BFF] px-4 py-2 text-sm font-medium text-[#F4F6FA] transition-colors hover:bg-[#2F6CE5] whitespace-nowrap"
          >
            <MessageSquarePlus className="h-4 w-4" />
            <span>New Conversation</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('agents')}
            className="inline-flex items-center gap-2 rounded-md border border-[#25344A] bg-[#101A2B] px-4 py-2 text-sm font-medium text-[#F4F6FA] transition-colors hover:border-[#397BFF] whitespace-nowrap"
          >
            <Bot className="h-4 w-4 text-[#A6B2C5]" />
            <span>Agent Studio</span>
          </button>
        </div>
      </section>

      {/* Usage & Platform Metrics */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#25344A] bg-[#101A2B] p-4">
          <p className="text-xs text-[#A6B2C5]">Conversations</p>
          <p className="mt-1 text-xl font-semibold text-[#F4F6FA] tabular-nums">
            {analytics?.summary.conversations ?? conversations.length}
          </p>
          <p className="mt-1 text-xs text-[#A6B2C5] tabular-nums">
            {analytics?.summary.messages ?? 0} total messages
          </p>
        </div>
        <div className="rounded-lg border border-[#25344A] bg-[#101A2B] p-4">
          <p className="text-xs text-[#A6B2C5]">Vector Memory Entries</p>
          <p className="mt-1 text-xl font-semibold text-[#F4F6FA] tabular-nums">
            {analytics?.summary.memories ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#A6B2C5] tabular-nums">
            {analytics?.summary.files ?? 0} indexed files
          </p>
        </div>
        <div className="rounded-lg border border-[#25344A] bg-[#101A2B] p-4">
          <p className="text-xs text-[#A6B2C5]">Validation Pass Rate</p>
          <p className="mt-1 text-xl font-semibold text-[#F4F6FA] tabular-nums">
            {analytics?.summary.validationPassRate ?? 100}%
          </p>
          <p className="mt-1 text-xs text-[#A6B2C5] tabular-nums">
            {analytics?.summary.evaluationsCount ?? 0} evaluated runs
          </p>
        </div>
        <div className="rounded-lg border border-[#25344A] bg-[#101A2B] p-4">
          <p className="text-xs text-[#A6B2C5]">Mean Orchestration Latency</p>
          <p className="mt-1 text-xl font-semibold text-[#F4F6FA] tabular-nums">
            {analytics?.summary.avgLatencyMs ? `${analytics.summary.avgLatencyMs} ms` : '—'}
          </p>
          <p className="mt-1 text-xs text-[#A6B2C5]">LangGraph StateGraph</p>
        </div>
      </section>

      {/* Multimodal Input Shortcuts */}
      <section className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#F4F6FA]">Multimodal Input Shortcuts</h2>
            <p className="text-xs text-[#A6B2C5]">
              Direct launch into active workspace pipelines based on configured server capabilities
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('workspace')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#397BFF] hover:underline whitespace-nowrap"
          >
            <span>Open Workspace</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {modalityItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                disabled={!item.active}
                onClick={() => onNewConversation(item.prompt, item.agent)}
                className="flex flex-col items-start gap-2 rounded-md border border-[#25344A] bg-[#101A2B] p-3.5 text-left transition-colors hover:border-[#397BFF] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <div className="flex w-full items-center justify-between">
                  <Icon className="h-4 w-4 text-[#397BFF]" />
                  <span className={`text-xs ${item.active ? 'text-[#A6B2C5]' : 'text-[#A6B2C5]/60'}`}>
                    {item.active ? 'Active' : 'Offline'}
                  </span>
                </div>
                <span className="text-sm font-medium text-[#F4F6FA]">{item.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Conversations & Agent Workflow Status */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#F4F6FA]">Recent Conversations</h2>
            <button
              type="button"
              onClick={() => onNewConversation()}
              className="text-xs font-medium text-[#397BFF] hover:underline"
            >
              Start Session
            </button>
          </div>

          {conversations.length === 0 ? (
            <div className="rounded-md border border-[#25344A] bg-[#101A2B] p-6 text-center">
              <p className="text-sm font-medium text-[#F4F6FA]">No conversations yet</p>
              <p className="mt-1 text-xs text-[#A6B2C5]">
                Start a conversation to inspect LangGraph execution stages, multimodal analysis, and citations.
              </p>
              <button
                type="button"
                onClick={() => onNewConversation()}
                className="mt-4 inline-flex items-center gap-2 rounded-md bg-[#397BFF] px-4 py-2 text-xs font-medium text-[#F4F6FA] hover:bg-[#2F6CE5]"
              >
                Create First Conversation
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#25344A] rounded-md border border-[#25344A] bg-[#101A2B]">
              {conversations.slice(0, 6).map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onOpenConversation(conv.id)}
                  className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-[#071426]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#F4F6FA]">{conv.title}</p>
                    <p className="mt-0.5 text-xs text-[#A6B2C5]">
                      {conv.model} · {conv.messageCount} message{conv.messageCount === 1 ? '' : 's'}
                      {conv.lastCheckpointStage ? ` · ${conv.lastCheckpointStage}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-[#A6B2C5] tabular-nums">
                    {new Date(conv.updatedAt).toLocaleDateString()}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5 lg:col-span-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#F4F6FA]">Agent Workflow Status</h2>
            <button
              type="button"
              onClick={() => onNavigate('memory')}
              className="inline-flex items-center gap-1 text-xs text-[#A6B2C5] hover:text-[#F4F6FA]"
            >
              <Database className="h-3.5 w-3.5" />
              <span>Memory</span>
            </button>
          </div>
          <div className="divide-y divide-[#25344A] rounded-md border border-[#25344A] bg-[#101A2B]">
            {agentWorkflows.map((agent) => (
              <button
                key={agent.name}
                type="button"
                onClick={() => onNewConversation('', agent.route)}
                className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#071426]"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F4F6FA]">{agent.name}</p>
                  <p className="truncate text-xs text-[#A6B2C5]">{agent.role}</p>
                </div>
                <span className="shrink-0 text-xs font-medium text-[#397BFF]">Ready</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Model Availability Registry */}
      <section className="rounded-lg border border-[#25344A] bg-[#0B1930] p-5">
        <h2 className="mb-3 text-base font-semibold text-[#F4F6FA]">Registered Model Adapters</h2>
        <div className="overflow-x-auto rounded-md border border-[#25344A] bg-[#101A2B]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#25344A] bg-[#071426] text-[#A6B2C5]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Model</th>
                <th className="px-4 py-2.5 font-medium">Provider</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Context</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#25344A]">
              {models.map((m) => (
                <tr key={m.id} className="hover:bg-[#071426]/60">
                  <td className="px-4 py-2.5 font-medium text-[#F4F6FA]">{m.label}</td>
                  <td className="px-4 py-2.5 capitalize text-[#A6B2C5]">{m.provider}</td>
                  <td className="px-4 py-2.5 text-[#A6B2C5]">{m.role}</td>
                  <td className="px-4 py-2.5 font-mono text-[#A6B2C5] tabular-nums">{m.contextWindow}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={
                        m.status === 'available'
                          ? 'text-emerald-400'
                          : m.status === 'degraded'
                            ? 'text-amber-400'
                            : m.status === 'circuit_open'
                              ? 'text-red-300'
                              : 'text-[#A6B2C5]'
                      }
                    >
                      {m.status === 'available'
                        ? 'Available'
                        : m.status === 'degraded'
                          ? 'Degraded'
                          : m.status === 'circuit_open'
                            ? 'Circuit Open'
                            : 'Unconfigured'}{' '}
                      · {m.statusReason}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

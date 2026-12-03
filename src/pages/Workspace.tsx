import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Globe,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { infinityApi } from '../services/api';
import type {
  ChatMessage,
  ConversationDetail,
  ConversationSummary,
  ModalityAvailability,
  RegisteredModel,
  StageEvent,
  UploadedFileItem,
} from '../types/infinity';
import { MarkdownRenderer } from '../components/chat/MarkdownRenderer';
import { SimpleChart } from '../components/chat/SimpleChart';
import { InfinityLogo } from '../components/common/InfinityLogo';

interface WorkspaceProps {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  starterPrompt?: string;
  starterAgent?: string;
  models: RegisteredModel[];
  modalities: ModalityAvailability | null;
  onSelectConversation: (id: string | null) => void;
  onConversationsChanged: () => void;
  onClearStarter: () => void;
}

export const Workspace: React.FC<WorkspaceProps> = ({
  conversations,
  activeConversationId,
  starterPrompt,
  starterAgent,
  models,
  modalities,
  onSelectConversation,
  onConversationsChanged,
  onClearStarter,
}) => {
  const [conversation, setConversation] = useState<ConversationDetail | null>(null);
  const [input, setInput] = useState('');
  const [selectedModel, setSelectedModel] = useState('gemini-3.1-flash-lite');
  const [responseMode, setResponseMode] = useState<'concise' | 'detailed'>('detailed');
  const [forcedAgent, setForcedAgent] = useState('auto');
  const [useSearch, setUseSearch] = useState(false);
  const [indexUploadsToMemory, setIndexUploadsToMemory] = useState(false);

  const [pendingFiles, setPendingFiles] = useState<UploadedFileItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [streamingStages, setStreamingStages] = useState<StageEvent[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [pendingUserMessage, setPendingUserMessage] = useState<ChatMessage | null>(null);
  const [expandedStagesMsgId, setExpandedStagesMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failoverNotice, setFailoverNotice] = useState<string | null>(null);
  const [interruptedNotice, setInterruptedNotice] = useState<{
    message: string;
    canContinue: boolean;
  } | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<{
    text: string;
    fileIds: string[];
    editMessageId?: string;
  } | null>(null);
  const [activeModelDuringRun, setActiveModelDuringRun] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (starterPrompt) {
      setInput(starterPrompt);
      if (starterAgent) setForcedAgent(starterAgent);
      onClearStarter();
    } else if (starterAgent) {
      setForcedAgent(starterAgent);
      onClearStarter();
    }
  }, [starterPrompt, starterAgent, onClearStarter]);

  useEffect(() => {
    if (!activeConversationId) {
      setConversation(null);
      return;
    }
    let cancelled = false;
    infinityApi
      .getConversation(activeConversationId)
      .then((res) => {
        if (!cancelled && res?.conversation) {
          setConversation(res.conversation);
          setSelectedModel(res.conversation.model || 'gemini-3.1-flash-lite');
          setResponseMode(res.conversation.responseMode || 'detailed');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load conversation.');
      });
    return () => {
      cancelled = true;
    };
  }, [activeConversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation?.messages.length, streamingText, streamingStages.length]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(fileList)) {
        const res = await infinityApi.uploadFile(file, indexUploadsToMemory);
        setPendingFiles((prev) => [...prev, res.file]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const toggleRecording = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const res = await infinityApi.transcribeAudioBlob(blob);
          if (res.transcript) {
            setInput((prev) => (prev ? `${prev} ${res.transcript}` : res.transcript));
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Audio transcription failed.');
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setError('Microphone access was denied or is unavailable in this browser.');
    }
  };

  const handleSpeakMessage = async (msg: ChatMessage) => {
    if (playingMsgId === msg.id && activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
      setPlayingMsgId(null);
      return;
    }

    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }

    setPlayingMsgId(msg.id);
    try {
      const plain = msg.content.replace(/```[\s\S]*?```/g, 'Code block omitted.').replace(/[#*_`]/g, '');
      const res = await infinityApi.synthesizeSpeech(plain);
      const audio = new Audio(`data:${res.mimeType};base64,${res.audioBase64}`);
      activeAudioRef.current = audio;
      audio.onended = () => {
        setPlayingMsgId(null);
        activeAudioRef.current = null;
      };
      await audio.play();
    } catch (err) {
      setPlayingMsgId(null);
      setError(err instanceof Error ? err.message : 'Text-to-speech playback failed.');
    }
  };

  const sendMessage = async (
    overrideText?: string,
    editMessageId?: string,
    overrideFileIds?: string[],
  ) => {
    const text = (overrideText ?? input).trim();
    const attachedSnapshot = [...pendingFiles];
    const resolvedFileIds = overrideFileIds ?? attachedSnapshot.map((f) => f.id);
    if (!text && resolvedFileIds.length === 0) return;
    if (streaming) return;

    setError(null);
    setFailoverNotice(null);
    setInterruptedNotice(null);
    setLastFailedPrompt(null);
    setActiveModelDuringRun(selectedModel);
    setStreaming(true);
    setStreamingStages([]);
    setStreamingText('');

    if (!overrideText && !overrideFileIds) {
      setInput('');
      setPendingFiles([]);
    }

    setPendingUserMessage({
      id: `pending-${Date.now()}`,
      role: 'user',
      content: text || 'Analyze the attached workspace file(s).',
      createdAt: new Date().toISOString(),
      attachments: attachedSnapshot.map((f) => ({
        fileId: f.id,
        name: f.originalName,
        mimeType: f.mimeType,
        size: f.size,
      })),
    });

    const controller = new AbortController();
    abortRef.current = controller;
    let resolvedConvId = activeConversationId || undefined;

    try {
      await infinityApi.streamChat(
        {
          conversationId: resolvedConvId,
          message: text,
          fileIds: resolvedFileIds,
          model: selectedModel,
          responseMode,
          useSearch,
          forcedAgent,
          editMessageId,
        },
        {
          onInit: (data) => {
            resolvedConvId = data.conversationId;
            if (!activeConversationId) {
              onSelectConversation(data.conversationId);
            }
          },
          onStage: (stage) => {
            setStreamingStages((prev) => [...prev, stage]);
          },
          onFailover: (info) => {
            setActiveModelDuringRun(info.toModel);
            setFailoverNotice(
              `Your selected AI model (${info.fromModel}) is temporarily unavailable. Switching to ${info.toModel}...`,
            );
          },
          onToken: (chunk) => {
            setStreamingText((prev) => prev + chunk);
          },
          onInterrupted: async (data) => {
            resolvedConvId = data.conversationId;
            const refreshed = await infinityApi.getConversation(data.conversationId);
            setConversation(refreshed.conversation);
            setPendingUserMessage(null);
            setStreamingText('');
            setStreamingStages([]);
            setInterruptedNotice({
              message: data.message,
              canContinue: data.partialPreserved,
            });
            onSelectConversation(data.conversationId);
            onConversationsChanged();
          },
          onComplete: async (data) => {
            resolvedConvId = data.conversationId;
            const refreshed = await infinityApi.getConversation(data.conversationId);
            setConversation(refreshed.conversation);
            setPendingUserMessage(null);
            setStreamingText('');
            setStreamingStages([]);
            if (data.failoverUsed) {
              setFailoverNotice(
                `Alternative model connected (${data.model}). You can continue your conversation.`,
              );
            } else {
              setFailoverNotice(null);
            }
            onSelectConversation(data.conversationId);
            onConversationsChanged();
          },
          onError: (msg) => {
            setLastFailedPrompt({
              text: text || 'Analyze the attached workspace file(s).',
              fileIds: resolvedFileIds,
              editMessageId,
            });
            setError(msg);
            onConversationsChanged();
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setLastFailedPrompt({
          text: text || 'Analyze the attached workspace file(s).',
          fileIds: resolvedFileIds,
          editMessageId,
        });
        setError(err instanceof Error ? err.message : 'Streaming failed.');
      }
      if (resolvedConvId) {
        try {
          const refreshed = await infinityApi.getConversation(resolvedConvId);
          setConversation(refreshed.conversation);
        } catch {
          // Ignore refresh error
        }
      }
    } finally {
      setStreaming(false);
      setPendingUserMessage(null);
      setActiveModelDuringRun(null);
      abortRef.current = null;
    }
  };

  const handleRetryFailedPrompt = async () => {
    if (!lastFailedPrompt || streaming) return;
    await sendMessage(
      lastFailedPrompt.text,
      lastFailedPrompt.editMessageId,
      lastFailedPrompt.fileIds,
    );
  };

  const handleContinueInterrupted = async () => {
    if (!conversation || streaming) return;
    setInterruptedNotice(null);
    await sendMessage(
      'Continue your previous partial response seamlessly from where it ended without repeating earlier paragraphs.',
    );
  };

  const handleRegenerateInterrupted = async () => {
    if (!conversation || streaming) return;
    const lastAssistantIdx = [...conversation.messages]
      .reverse()
      .findIndex((m) => m.role === 'assistant');
    if (lastAssistantIdx === -1) return;
    const actualIdx = conversation.messages.length - 1 - lastAssistantIdx;
    setInterruptedNotice(null);
    await handleRegenerate(actualIdx);
  };

  const handleStopGeneration = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const handleRegenerate = async (assistantIndex: number) => {
    if (!conversation || streaming) return;
    const prevUser = [...conversation.messages.slice(0, assistantIndex)]
      .reverse()
      .find((m) => m.role === 'user');
    if (!prevUser) return;
    await sendMessage(prevUser.content, prevUser.id);
  };

  const handleSaveEdit = async (msgId: string) => {
    if (!editDraft.trim()) return;
    setEditingMsgId(null);
    await sendMessage(editDraft, msgId);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await infinityApi.deleteConversation(id);
      if (activeConversationId === id) {
        onSelectConversation(null);
        setConversation(null);
      }
      onConversationsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  };

  const safeModels = Array.isArray(models) ? models : [];
  const safeConversations = Array.isArray(conversations) ? conversations : [];
  const displayMessages = Array.isArray(conversation?.messages) ? conversation.messages : [];
  const activeModelMeta = safeModels.find((m) => m.id === (activeModelDuringRun || selectedModel));
  const modelStatusLabel =
    activeModelMeta?.status === 'available'
      ? 'Available'
      : activeModelMeta?.status === 'degraded'
        ? 'Degraded'
        : activeModelMeta?.status === 'circuit_open'
          ? 'Circuit Open'
          : 'Unconfigured';
  const modelStatusColor =
    activeModelMeta?.status === 'available'
      ? 'text-emerald-400'
      : activeModelMeta?.status === 'degraded'
        ? 'text-amber-300'
        : activeModelMeta?.status === 'circuit_open'
          ? 'text-red-300'
          : 'text-[#A6B2C5]';

  return (
    <div className="mx-auto flex h-[calc(100vh-8.5rem)] max-w-7xl gap-4">
      {/* Left Conversation History Rail */}
      <aside className="hidden w-64 shrink-0 flex-col rounded-lg border border-[#25344A] bg-[#0B1930] lg:flex">
        <div className="flex items-center justify-between border-b border-[#25344A] p-3">
          <span className="text-xs font-semibold text-[#F4F6FA]">Conversations</span>
          <button
            type="button"
            onClick={() => {
              onSelectConversation(null);
              setConversation(null);
              setError(null);
            }}
            className="inline-flex items-center gap-1 rounded bg-[#397BFF] px-2.5 py-1 text-xs font-medium text-[#F4F6FA] hover:bg-[#2F6CE5]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {safeConversations.length === 0 ? (
            <p className="px-2 py-4 text-xs text-[#A6B2C5]">No saved conversations yet.</p>
          ) : (
            safeConversations.map((c) => {
              const active = c.id === activeConversationId;
              return (
                <div
                  key={c.id}
                  className={`group flex items-center justify-between rounded-md px-2.5 py-2 text-xs transition-colors ${
                    active ? 'bg-[#101A2B] text-[#F4F6FA]' : 'text-[#A6B2C5] hover:bg-[#101A2B]/60 hover:text-[#F4F6FA]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectConversation(c.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate font-medium">{c.title}</p>
                    <p className="mt-0.5 text-[11px] text-[#A6B2C5]/80 tabular-nums">
                      {c.messageCount} msgs
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteConversation(c.id)}
                    className="ml-1 rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 hover:text-red-300"
                    aria-label={`Delete conversation ${c.title}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Multimodal Chat Canvas */}
      <section className="flex min-w-0 flex-1 flex-col rounded-lg border border-[#25344A] bg-[#0B1930]">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#25344A] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              aria-label="Select AI Model"
              className="rounded-md border border-[#25344A] bg-[#080B12] px-2.5 py-1.5 text-xs text-[#F4F6FA] focus:border-[#397BFF] focus:outline-none"
            >
              {safeModels
                .filter((m) => !m.capabilities?.includes('embeddings') && !m.capabilities?.includes('audio_out'))
                .map((m) => {
                  const suffix =
                    m.status === 'available'
                      ? ''
                      : m.status === 'degraded'
                        ? ' (Degraded)'
                        : m.status === 'circuit_open'
                          ? ' (Circuit Open)'
                          : ' (Unconfigured)';
                  return (
                    <option
                      key={m.id}
                      value={m.id}
                      disabled={m.status === 'unconfigured' || m.status === 'circuit_open'}
                    >
                      {m.label}
                      {suffix}
                    </option>
                  );
                })}
            </select>
            {activeModelMeta && (
              <span
                className="text-xs text-[#A6B2C5] tabular-nums"
                title={activeModelMeta.statusReason}
              >
                <span className={modelStatusColor}>{modelStatusLabel}</span>
                {activeModelMeta.health && activeModelMeta.health.avgLatencyMs > 0
                  ? ` · ${activeModelMeta.health.successRate}% · ${activeModelMeta.health.avgLatencyMs}ms`
                  : ''}
              </span>
            )}

            <select
              value={forcedAgent}
              onChange={(e) => setForcedAgent(e.target.value)}
              aria-label="Select Agent Routing"
              className="rounded-md border border-[#25344A] bg-[#080B12] px-2.5 py-1.5 text-xs text-[#F4F6FA] focus:border-[#397BFF] focus:outline-none"
            >
              <option value="auto">LangGraph Auto-Route</option>
              <option value="research">Research Agent</option>
              <option value="coding">Coding Agent</option>
              <option value="data_analysis">Data Analysis Agent</option>
              <option value="document">Document Agent</option>
              <option value="multimodal">Multimodal Agent</option>
              <option value="workflow">Workflow Coordinator</option>
            </select>

            <div className="flex items-center rounded-md border border-[#25344A] bg-[#080B12] p-0.5">
              {(['concise', 'detailed'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setResponseMode(mode)}
                  className={`rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                    responseMode === mode ? 'bg-[#101A2B] text-[#F4F6FA]' : 'text-[#A6B2C5] hover:text-[#F4F6FA]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => setUseSearch((v) => !v)}
              disabled={!modalities?.webGrounding}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 transition-colors whitespace-nowrap ${
                useSearch
                  ? 'border-[#397BFF] bg-[#397BFF]/15 text-[#F4F6FA]'
                  : 'border-[#25344A] bg-[#080B12] text-[#A6B2C5] hover:text-[#F4F6FA]'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Web Grounding</span>
            </button>
          </div>
        </div>

        {/* Message Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5">
          {displayMessages.length === 0 && !pendingUserMessage && !streaming ? (
            <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
              <InfinityLogo size={48} />
              <h2 className="mt-4 text-base font-semibold text-[#F4F6FA]">
                INFINITY AI Multimodal Workspace
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#A6B2C5]">
                Ask complex questions, attach images, PDFs, CSV datasets, audio recordings, or code files. Every prompt passes through LangGraph intent routing, vector memory retrieval, specialist execution, and validation.
              </p>
              <div className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  'Compare Python FastAPI and Node Express for streaming SSE workflows.',
                  'Write and evaluate a JavaScript function that computes a 7-day moving average.',
                  'Analyze key architectural trade-offs in multi-agent LangGraph orchestration.',
                  'Help me audit a system design for PII isolation and input validation.',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setInput(sample)}
                    className="rounded-md border border-[#25344A] bg-[#101A2B] p-3 text-left text-xs text-[#A6B2C5] transition-colors hover:border-[#397BFF] hover:text-[#F4F6FA]"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {displayMessages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const stagesOpen = expandedStagesMsgId === msg.id;

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-lg border px-4 py-3 md:max-w-[82%] ${
                        isUser
                          ? 'border-[#397BFF]/40 bg-[#101A2B] text-[#F4F6FA]'
                          : 'border-[#25344A] bg-[#071426] text-[#F4F6FA]'
                      }`}
                    >
                      {/* Unboxed Metadata Line */}
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-xs text-[#A6B2C5]">
                        <span>
                          {isUser
                            ? 'You'
                            : `${msg.agentUsed || 'INFINITY AI'} · ${msg.model || selectedModel}${
                                msg.intent ? ` · ${msg.intent}` : ''
                              }`}
                        </span>
                        <span className="tabular-nums">
                          {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="mb-2.5 flex flex-wrap gap-2 text-xs text-[#A6B2C5]">
                          {msg.attachments.map((att) => (
                            <span
                              key={att.fileId}
                              className="inline-flex items-center gap-1.5 rounded border border-[#25344A] bg-[#080B12] px-2 py-1"
                            >
                              <FileText className="h-3.5 w-3.5 text-[#397BFF]" />
                              <span>{att.name}</span>
                              <span className="tabular-nums">({Math.max(1, Math.round(att.size / 1024))} KB)</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {isUser && editingMsgId === msg.id ? (
                        <div className="space-y-2">
                          <textarea
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            rows={3}
                            className="w-full rounded border border-[#25344A] bg-[#080B12] p-2 text-sm text-[#F4F6FA] focus:border-[#397BFF] focus:outline-none"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingMsgId(null)}
                              className="rounded border border-[#25344A] px-2.5 py-1 text-xs text-[#A6B2C5]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(msg.id)}
                              className="rounded bg-[#397BFF] px-3 py-1 text-xs font-medium text-[#F4F6FA]"
                            >
                              Save & Run
                            </button>
                          </div>
                        </div>
                      ) : isUser ? (
                        <p className="whitespace-pre-wrap text-sm leading-relaxed">{msg.content}</p>
                      ) : (
                        <MarkdownRenderer content={msg.content} />
                      )}

                      {msg.chartData && <SimpleChart chart={msg.chartData} />}

                      {msg.citations && msg.citations.length > 0 && (
                        <div className="mt-3 border-t border-[#25344A] pt-2.5">
                          <p className="mb-1.5 text-xs font-medium text-[#A6B2C5]">Sources & Grounding</p>
                          <div className="space-y-1">
                            {msg.citations.map((cit, cIdx) => (
                              <div key={`${cit.title}-${cIdx}`} className="flex items-center gap-2 text-xs text-[#A6B2C5]">
                                <span className="font-mono text-[#397BFF]">[{cIdx + 1}]</span>
                                {cit.uri ? (
                                  <a
                                    href={cit.uri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[#6CA0FF] hover:underline truncate"
                                  >
                                    <span className="truncate">{cit.title}</span>
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                  </a>
                                ) : (
                                  <span className="truncate">
                                    {cit.title} ({cit.sourceType})
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Action Footer */}
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#25344A] pt-2 text-xs text-[#A6B2C5]">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 hover:text-[#F4F6FA]"
                          >
                            {copiedId === msg.id ? <Check className="h-3.5 w-3.5 text-[#397BFF]" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                          </button>

                          {isUser ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditDraft(msg.content);
                              }}
                              className="inline-flex items-center gap-1 hover:text-[#F4F6FA]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleRegenerate(idx)}
                                disabled={streaming}
                                className="inline-flex items-center gap-1 hover:text-[#F4F6FA] disabled:opacity-50"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                <span>Regenerate</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSpeakMessage(msg)}
                                className="inline-flex items-center gap-1 hover:text-[#F4F6FA]"
                              >
                                <Volume2 className="h-3.5 w-3.5" />
                                <span>{playingMsgId === msg.id ? 'Stop Audio' : 'Read Aloud'}</span>
                              </button>
                            </>
                          )}
                        </div>

                        {!isUser && msg.executionSummary && msg.executionSummary.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedStagesMsgId(stagesOpen ? null : msg.id)}
                            className="inline-flex items-center gap-1 text-[#A6B2C5] hover:text-[#F4F6FA]"
                          >
                            <span>
                              LangGraph Trace ({msg.executionSummary.length} stages)
                            </span>
                            {stagesOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          </button>
                        )}
                      </div>

                      {!isUser && stagesOpen && msg.executionSummary && (
                        <div className="mt-2.5 space-y-1.5 rounded border border-[#25344A] bg-[#080B12] p-2.5 text-xs">
                          {msg.executionSummary.map((st, sIdx) => (
                            <div key={`${st.stage}-${sIdx}`} className="flex items-start justify-between gap-3">
                              <div>
                                <span className="font-medium text-[#F4F6FA]">{st.stage}: </span>
                                <span className="text-[#A6B2C5]">{st.detail}</span>
                              </div>
                              {typeof st.durationMs === 'number' && (
                                <span className="shrink-0 font-mono text-[#A6B2C5] tabular-nums">
                                  {st.durationMs}ms
                                </span>
                              )}
                            </div>
                          ))}
                          {msg.validation && (
                            <p className="border-t border-[#25344A] pt-1.5 text-[#A6B2C5]">
                              Validation: {msg.validation.passed ? 'Passed' : 'Refined'} · Grounding: {msg.validation.groundedness}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Optimistic Pending User Message & Live Streaming Output */}
              {pendingUserMessage && (
                <div className="flex flex-col items-end">
                  <div className="max-w-[92%] rounded-lg border border-[#397BFF]/40 bg-[#101A2B] px-4 py-3 text-sm text-[#F4F6FA] md:max-w-[82%]">
                    <p className="mb-1 text-xs text-[#A6B2C5]">You</p>
                    <p className="whitespace-pre-wrap">{pendingUserMessage.content}</p>
                  </div>
                </div>
              )}

              {streaming && (
                <div className="flex flex-col items-start">
                  <div className="w-full max-w-[92%] rounded-lg border border-[#25344A] bg-[#071426] px-4 py-3 md:max-w-[82%]">
                    <div className="mb-2 flex items-center gap-2.5 text-xs text-[#A6B2C5]">
                      <InfinityLogo size={20} animate />
                      <span>LangGraph Workflow Executing...</span>
                    </div>
                    {streamingStages.length > 0 && (
                      <div className="mb-3 space-y-1 rounded border border-[#25344A] bg-[#080B12] p-2.5 text-xs">
                        {streamingStages.map((st, idx) => (
                          <div key={`${st.stage}-${idx}`} className="flex items-center justify-between gap-3">
                            <span className="text-[#A6B2C5]">
                              <strong className="text-[#F4F6FA]">{st.stage}</strong> — {st.detail}
                            </span>
                            {typeof st.durationMs === 'number' && (
                              <span className="font-mono text-[#A6B2C5] tabular-nums">{st.durationMs}ms</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {streamingText ? (
                      <MarkdownRenderer content={streamingText} />
                    ) : (
                      <p className="text-xs text-[#A6B2C5]">Synthesizing grounded response...</p>
                    )}
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {failoverNotice && (
          <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-md border border-[#397BFF]/50 bg-[#101A2B] px-3 py-2 text-xs text-[#F4F6FA]">
            <span>{failoverNotice}</span>
            <button
              type="button"
              onClick={() => setFailoverNotice(null)}
              aria-label="Dismiss failover notice"
              className="text-[#A6B2C5] hover:text-[#F4F6FA]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {interruptedNotice && (
          <div className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-950/25 px-3 py-2 text-xs text-amber-100">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span>{interruptedNotice.message}</span>
            </div>
            <div className="flex items-center gap-2">
              {interruptedNotice.canContinue && (
                <button
                  type="button"
                  onClick={() => void handleContinueInterrupted()}
                  disabled={streaming}
                  className="rounded border border-[#397BFF]/60 bg-[#397BFF]/20 px-2.5 py-1 font-medium text-[#F4F6FA] hover:bg-[#397BFF]/30 disabled:opacity-50"
                >
                  Continue
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleRegenerateInterrupted()}
                disabled={streaming}
                className="rounded border border-[#25344A] bg-[#101A2B] px-2.5 py-1 font-medium text-[#F4F6FA] hover:border-[#397BFF] disabled:opacity-50"
              >
                Regenerate
              </button>
              <button
                type="button"
                onClick={() => setInterruptedNotice(null)}
                aria-label="Dismiss interruption notice"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
            <span>{error}</span>
            <div className="flex items-center gap-2">
              {lastFailedPrompt && (
                <button
                  type="button"
                  onClick={() => void handleRetryFailedPrompt()}
                  disabled={streaming}
                  className="inline-flex items-center gap-1 rounded border border-red-400/50 bg-red-900/40 px-2.5 py-1 font-medium text-red-100 hover:bg-red-800/50 disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              )}
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Composer */}
        <div className="border-t border-[#25344A] bg-[#080B12] p-3 rounded-b-lg">
          {pendingFiles.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {pendingFiles.map((f) => (
                <div
                  key={f.id}
                  className="inline-flex items-center gap-2 rounded border border-[#25344A] bg-[#101A2B] px-2.5 py-1 text-xs text-[#F4F6FA]"
                >
                  <FileText className="h-3.5 w-3.5 text-[#397BFF]" />
                  <span>{f.originalName}</span>
                  <button
                    type="button"
                    onClick={() => setPendingFiles((prev) => prev.filter((item) => item.id !== f.id))}
                    className="text-[#A6B2C5] hover:text-red-300"
                    aria-label={`Remove ${f.originalName}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleFileChange}
              className="hidden"
              accept="image/*,application/pdf,.csv,.json,.txt,.md,.py,.ts,.tsx,.js,.jsx,.sql,audio/*,video/*"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || streaming}
              title="Attach image, PDF, CSV, code, audio, or video"
              className="rounded-md border border-[#25344A] bg-[#101A2B] p-2.5 text-[#A6B2C5] transition-colors hover:border-[#397BFF] hover:text-[#F4F6FA] disabled:opacity-50"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={toggleRecording}
              disabled={transcribing || streaming}
              title={recording ? 'Stop recording and transcribe' : 'Record voice prompt'}
              className={`rounded-md border p-2.5 transition-colors disabled:opacity-50 ${
                recording
                  ? 'border-red-400 bg-red-950/40 text-red-200'
                  : 'border-[#25344A] bg-[#101A2B] text-[#A6B2C5] hover:border-[#397BFF] hover:text-[#F4F6FA]'
              }`}
            >
              {recording ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              rows={2}
              placeholder={
                uploading
                  ? 'Processing uploaded file...'
                  : transcribing
                    ? 'Transcribing speech...'
                    : 'Enter a prompt, paste code, or attach multimodal files (Enter to send, Shift+Enter for newline)...'
              }
              className="min-h-[44px] flex-1 resize-none rounded-md border border-[#25344A] bg-[#101A2B] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/60 focus:border-[#397BFF] focus:outline-none"
            />

            {streaming ? (
              <button
                type="button"
                onClick={handleStopGeneration}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-400/50 bg-red-950/40 px-4 py-2.5 text-xs font-medium text-red-200 hover:bg-red-900/50 whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void sendMessage()}
                disabled={uploading || (!input.trim() && pendingFiles.length === 0)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#397BFF] px-4 py-2.5 text-xs font-medium text-[#F4F6FA] transition-colors hover:bg-[#2F6CE5] disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between text-[11px] text-[#A6B2C5]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={indexUploadsToMemory}
                onChange={(e) => setIndexUploadsToMemory(e.target.checked)}
                className="rounded border-[#25344A] bg-[#101A2B]"
              />
              <span>Index uploaded text/CSV files into long-term vector memory</span>
            </label>
            <span>Max upload size: 15 MB</span>
          </div>
        </div>
      </section>
    </div>
  );
};

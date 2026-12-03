import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Database,
  LayoutDashboard,
  LogIn,
  MessageSquare,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { infinityApi } from './services/api';
import type {
  AnalyticsResponse,
  AuthStatus,
  AuthUser,
  ConversationSummary,
  ModalityAvailability,
  RegisteredModel,
} from './types/infinity';
import { InfinityLogo } from './components/common/InfinityLogo';
import { ParticleCanvas } from './components/common/ParticleCanvas';
import { AuthModal } from './components/common/AuthModal';
import { Dashboard } from './pages/Dashboard';
import { Workspace } from './pages/Workspace';
import { AgentsAndTools } from './pages/AgentsAndTools';
import { KnowledgeMemory } from './pages/KnowledgeMemory';
import { Analytics } from './pages/Analytics';

type NavTab = 'dashboard' | 'workspace' | 'agents' | 'memory' | 'analytics';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [models, setModels] = useState<RegisteredModel[]>([]);
  const [modalities, setModalities] = useState<ModalityAvailability | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);

  const [starterPrompt, setStarterPrompt] = useState<string | undefined>(undefined);
  const [starterAgent, setStarterAgent] = useState<string | undefined>(undefined);

  const refreshWorkspaceData = useCallback(async () => {
    try {
      const [modelsRes, convsRes, analyticsRes] = await Promise.all([
        infinityApi.getModels(),
        infinityApi.listConversations(),
        infinityApi.getAnalytics(),
      ]);
      if (Array.isArray(modelsRes?.models)) setModels(modelsRes.models);
      if (modelsRes?.modalities) setModalities(modelsRes.modalities);
      if (Array.isArray(convsRes?.conversations)) setConversations(convsRes.conversations);
      setAnalytics(analyticsRes);
    } catch {
      // Ignore refresh failure if unauthenticated
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    async function init() {
      try {
        const [status, modelsRes] = await Promise.all([
          infinityApi.getAuthStatus(),
          infinityApi.getModels(),
        ]);
        if (!mounted) return;
        setAuthStatus(status);
        setModels(Array.isArray(modelsRes?.models) ? modelsRes.models : []);
        setModalities(modelsRes?.modalities ?? null);

        if (status?.authenticated && status.user) {
          setUser(status.user);
        } else {
          // Initialize isolated per-session workspace token automatically for immediate access
          const guestUser = await infinityApi.startWorkspaceSession('Workspace Analyst');
          if (!mounted) return;
          setUser(guestUser);
        }
      } catch {
        // Keep safe empty defaults if initial API requests fail transiently
      } finally {
        if (mounted) setBooting(false);
      }
    }
    void init();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (user) {
      void refreshWorkspaceData();
    }
  }, [user, refreshWorkspaceData]);

  const handleNewConversation = (prompt?: string, agent?: string) => {
    setActiveConversationId(null);
    setStarterPrompt(prompt);
    setStarterAgent(agent);
    setActiveTab('workspace');
  };

  const handleOpenConversation = (id: string) => {
    setActiveConversationId(id);
    setActiveTab('workspace');
  };

  if (booting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#080B12] text-[#F4F6FA]">
        <InfinityLogo size={56} animate />
        <p className="mt-4 text-sm font-semibold tracking-wide">INFINITY AI</p>
        <p className="mt-1 text-xs text-[#A6B2C5]">Initializing LangGraph Orchestration...</p>
      </div>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'workspace', label: 'Workspace', icon: MessageSquare },
    { id: 'agents', label: 'Agents', icon: Bot },
    { id: 'memory', label: 'Memory', icon: Database },
    { id: 'analytics', label: 'Evaluation', icon: Activity },
  ];

  return (
    <div className="relative min-h-screen bg-[#080B12] text-[#F4F6FA]">
      <ParticleCanvas />

      {/* Top Navigation Contract: 3 zones separated cleanly */}
      <header className="sticky top-0 z-30 border-b border-[#25344A] bg-[#071426]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 py-3 sm:px-6">
          {/* Zone 1: Brand wordmark + SVG Logo */}
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <InfinityLogo size={26} />
            <span className="font-display text-sm font-semibold tracking-tight text-[#F4F6FA]">
              INFINITY AI
            </span>
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="hidden items-center gap-6 md:flex" aria-label="Primary Navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex items-center gap-1.5 border-b-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#397BFF] text-[#F4F6FA]'
                      : 'border-transparent text-[#A6B2C5] hover:text-[#F4F6FA]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary Account / Workspace Action */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-md border border-[#25344A] bg-[#101A2B] px-3 py-1.5 text-xs font-medium text-[#F4F6FA] transition-colors hover:border-[#397BFF] whitespace-nowrap shrink-0"
            >
              <LogIn className="h-3.5 w-3.5 text-[#397BFF]" />
              <span>{user?.role === 'guest' ? 'Sign In' : user?.name || 'Account'}</span>
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="flex items-center gap-2 overflow-x-auto border-t border-[#25344A] px-4 py-2 md:hidden">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                activeTab === item.id ? 'bg-[#397BFF] text-[#F4F6FA]' : 'text-[#A6B2C5]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="relative z-10 px-4 py-6 sm:px-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {activeTab === 'dashboard' && (
              <Dashboard
                userName={user?.name || 'Workspace Analyst'}
                conversations={conversations}
                models={models}
                modalities={modalities}
                analytics={analytics}
                onNewConversation={handleNewConversation}
                onOpenConversation={handleOpenConversation}
                onNavigate={setActiveTab}
              />
            )}

            {activeTab === 'workspace' && (
              <Workspace
                conversations={conversations}
                activeConversationId={activeConversationId}
                starterPrompt={starterPrompt}
                starterAgent={starterAgent}
                models={models}
                modalities={modalities}
                onSelectConversation={setActiveConversationId}
                onConversationsChanged={refreshWorkspaceData}
                onClearStarter={() => {
                  setStarterPrompt(undefined);
                  setStarterAgent(undefined);
                }}
              />
            )}

            {activeTab === 'agents' && (
              <AgentsAndTools
                models={models}
                onLaunchModule={(prompt, agent) => handleNewConversation(prompt, agent)}
              />
            )}

            {activeTab === 'memory' && (
              <KnowledgeMemory onRefreshSummary={refreshWorkspaceData} />
            )}

            {activeTab === 'analytics' && (
              <Analytics
                analytics={analytics}
                models={models}
                onRefresh={refreshWorkspaceData}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <AuthModal
        open={authModalOpen}
        authStatus={authStatus}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(loggedInUser) => {
          setUser(loggedInUser);
          setActiveConversationId(null);
        }}
      />
    </div>
  );
}

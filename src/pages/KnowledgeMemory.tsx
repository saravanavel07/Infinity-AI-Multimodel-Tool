import React, { useEffect, useState } from 'react';
import { Database, Plus, Search, Trash2 } from 'lucide-react';
import { infinityApi } from '../services/api';
import type { MemoryItem } from '../types/infinity';

interface KnowledgeMemoryProps {
  onRefreshSummary?: () => void;
}

export const KnowledgeMemory: React.FC<KnowledgeMemoryProps> = ({ onRefreshSummary }) => {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [scopeFilter, setScopeFilter] = useState<'all' | 'long_term' | 'short_term'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ score: number; memory: MemoryItem }> | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [scope, setScope] = useState<'long_term' | 'short_term'>('long_term');
  const [tagsText, setTagsText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMemories = async () => {
    setLoading(true);
    try {
      const res = await infinityApi.listMemories();
      setMemories(res.memories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load memories.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMemories();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await infinityApi.createMemory({ title, content, scope, tags });
      setTitle('');
      setContent('');
      setTagsText('');
      await loadMemories();
      onRefreshSummary?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save memory entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const res = await infinityApi.searchMemories(searchQuery);
      setSearchResults(res.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Semantic search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await infinityApi.deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
      if (searchResults) {
        setSearchResults((prev) => prev?.filter((r) => r.memory.id !== id) ?? null);
      }
      onRefreshSummary?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.');
    }
  };

  const handleClearScope = async (target?: 'short_term' | 'long_term') => {
    try {
      await infinityApi.clearMemories(target);
      await loadMemories();
      setSearchResults(null);
      onRefreshSummary?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear memory.');
    }
  };

  const visibleMemories = memories.filter((m) => scopeFilter === 'all' || m.scope === scopeFilter);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-lg border border-[#25344A] bg-[#0B1930] p-5 md:flex-row md:items-center">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F6FA]">Memory & RAG Knowledge Base</h1>
          <p className="mt-1 text-xs text-[#A6B2C5]">
            User-isolated short-term session context and long-term vector embeddings powered by Gemini Embedding 2.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleClearScope('short_term')}
            className="rounded-md border border-[#25344A] bg-[#101A2B] px-3 py-1.5 text-xs font-medium text-[#A6B2C5] hover:border-[#397BFF] hover:text-[#F4F6FA]"
          >
            Clear Short-Term
          </button>
          <button
            type="button"
            onClick={() => handleClearScope('long_term')}
            className="rounded-md border border-[#25344A] bg-[#101A2B] px-3 py-1.5 text-xs font-medium text-red-300 hover:border-red-400"
          >
            Clear Long-Term
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/40 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Create Persistent Memory */}
        <form
          onSubmit={handleCreate}
          className="space-y-4 rounded-lg border border-[#25344A] bg-[#0B1930] p-5 lg:col-span-5"
        >
          <h2 className="text-sm font-semibold text-[#F4F6FA]">Store Knowledge Entry</h2>
          <div>
            <label className="mb-1 block text-xs text-[#A6B2C5]">Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Q4 Infrastructure Architecture Standards"
              className="w-full rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/50 focus:border-[#397BFF] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[#A6B2C5]">Memory Layer</label>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as 'long_term' | 'short_term')}
              className="w-full rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] focus:border-[#397BFF] focus:outline-none"
            >
              <option value="long_term">Long-Term Persistent Knowledge</option>
              <option value="short_term">Short-Term Task Context</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-[#A6B2C5]">Content</label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={5}
              placeholder="Enter facts, project guidelines, or domain notes to embed and retrieve during LangGraph reasoning..."
              className="w-full rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/50 focus:border-[#397BFF] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[#A6B2C5]">Tags (comma-separated)</label>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="architecture, compliance, python"
              className="w-full rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/50 focus:border-[#397BFF] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#397BFF] px-4 py-2 text-sm font-medium text-[#F4F6FA] hover:bg-[#2F6CE5] disabled:opacity-60"
          >
            <Plus className="h-4 w-4" />
            <span>{saving ? 'Generating Vector Embedding...' : 'Save to Vector Memory'}</span>
          </button>
        </form>

        {/* Semantic Search + Stored Entries */}
        <div className="space-y-4 lg:col-span-7">
          <form onSubmit={handleSearch} className="flex gap-2 rounded-lg border border-[#25344A] bg-[#0B1930] p-4">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) setSearchResults(null);
              }}
              placeholder="Semantic vector search across stored memories..."
              className="flex-1 rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/50 focus:border-[#397BFF] focus:outline-none"
            />
            <button
              type="submit"
              disabled={searching}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#101A2B] border border-[#25344A] px-4 py-2 text-xs font-medium text-[#F4F6FA] hover:border-[#397BFF] whitespace-nowrap"
            >
              <Search className="h-3.5 w-3.5" />
              <span>{searching ? 'Searching...' : 'Retrieve'}</span>
            </button>
          </form>

          {searchResults !== null && (
            <div className="rounded-lg border border-[#25344A] bg-[#0B1930] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#F4F6FA]">
                  Vector Retrieval Results ({searchResults.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setSearchResults(null)}
                  className="text-xs text-[#A6B2C5] hover:text-[#F4F6FA]"
                >
                  Clear Search
                </button>
              </div>
              {searchResults.length === 0 ? (
                <p className="text-xs text-[#A6B2C5]">No matching vectors above similarity threshold.</p>
              ) : (
                <div className="space-y-2.5">
                  {searchResults.map((hit) => (
                    <div key={hit.memory.id} className="rounded-md border border-[#25344A] bg-[#101A2B] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-[#F4F6FA]">{hit.memory.title}</span>
                        <span className="font-mono text-xs text-[#397BFF] tabular-nums">
                          score {hit.score.toFixed(3)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#A6B2C5]">{hit.memory.content}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="rounded-lg border border-[#25344A] bg-[#0B1930] p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-[#397BFF]" />
                <h2 className="text-sm font-semibold text-[#F4F6FA]">
                  Stored Memory Entries ({visibleMemories.length})
                </h2>
              </div>
              <div className="flex items-center gap-1 rounded-md border border-[#25344A] bg-[#080B12] p-1">
                {(['all', 'long_term', 'short_term'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setScopeFilter(f)}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      scopeFilter === f ? 'bg-[#101A2B] text-[#F4F6FA]' : 'text-[#A6B2C5] hover:text-[#F4F6FA]'
                    }`}
                  >
                    {f === 'all' ? 'All' : f === 'long_term' ? 'Long-Term' : 'Short-Term'}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <p className="py-6 text-center text-xs text-[#A6B2C5]">Loading vector memory...</p>
            ) : visibleMemories.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#A6B2C5]">
                No memory entries saved yet. Add project context on the left or upload documents in the Workspace with memory indexing enabled.
              </p>
            ) : (
              <div className="divide-y divide-[#25344A] rounded-md border border-[#25344A] bg-[#101A2B]">
                {visibleMemories.map((mem) => (
                  <div key={mem.id} className="flex items-start justify-between gap-4 p-3.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#F4F6FA]">{mem.title}</p>
                      <p className="mt-0.5 text-xs text-[#A6B2C5]">
                        {mem.scope === 'long_term' ? 'Long-Term' : 'Short-Term'}
                        {mem.tags.length > 0 ? ` · ${mem.tags.join(', ')}` : ''}
                        {' · '}
                        {new Date(mem.createdAt).toLocaleDateString()}
                      </p>
                      <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-[#F4F6FA]/85">
                        {mem.content}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(mem.id)}
                      className="rounded p-1.5 text-[#A6B2C5] transition-colors hover:bg-[#071426] hover:text-red-300"
                      aria-label={`Delete memory ${mem.title}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

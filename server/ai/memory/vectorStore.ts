import crypto from 'crypto';
import { db, type MemoryRecord } from '../../store.ts';
import { generateEmbedding } from '../models/adapters.ts';

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

function keywordOverlapScore(query: string, content: string): number {
  const qTokens = new Set(
    query
      .toLowerCase()
      .split(/\W+/)
      .filter((t) => t.length > 2),
  );
  if (qTokens.size === 0) return 0;
  const cLower = content.toLowerCase();
  let matches = 0;
  for (const token of qTokens) {
    if (cLower.includes(token)) matches += 1;
  }
  return matches / qTokens.size;
}

export async function upsertMemoryEntry(params: {
  userId: string;
  scope: 'short_term' | 'long_term';
  title: string;
  content: string;
  tags?: string[];
  sourceFile?: string;
}): Promise<MemoryRecord> {
  let embedding: number[] = [];
  try {
    embedding = await generateEmbedding(`${params.title}\n${params.content}`);
  } catch {
    embedding = [];
  }

  const record: MemoryRecord = {
    id: crypto.randomUUID(),
    userId: params.userId,
    scope: params.scope,
    title: params.title.trim(),
    content: params.content.trim(),
    tags: params.tags || [],
    embedding,
    sourceFile: params.sourceFile,
    createdAt: new Date().toISOString(),
  };

  db.update((state) => {
    state.memories.unshift(record);
  });

  // Optional external Qdrant sync when QDRANT_URL is configured
  const qdrantUrl = process.env.QDRANT_URL;
  if (qdrantUrl && embedding.length > 0) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (process.env.QDRANT_API_KEY) {
        headers['api-key'] = process.env.QDRANT_API_KEY;
      }
      await fetch(`${qdrantUrl.replace(/\/$/, '')}/collections/infinity_memory/points`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          points: [
            {
              id: record.id,
              vector: embedding,
              payload: {
                userId: record.userId,
                scope: record.scope,
                title: record.title,
                content: record.content,
                tags: record.tags,
              },
            },
          ],
        }),
      });
    } catch {
      // Local vector index remains authoritative if external Qdrant is unreachable
    }
  }

  return record;
}

export interface RetrievedMemoryResult {
  record: MemoryRecord;
  score: number;
}

export async function searchUserMemories(
  userId: string,
  query: string,
  topK = 5,
): Promise<RetrievedMemoryResult[]> {
  const userMemories = db.getState().memories.filter((m) => m.userId === userId);
  if (userMemories.length === 0) return [];

  let queryVector: number[] = [];
  try {
    queryVector = await generateEmbedding(query);
  } catch {
    queryVector = [];
  }

  const scored = userMemories.map((record) => {
    const vectorScore = queryVector.length > 0 && record.embedding.length > 0
      ? cosineSimilarity(queryVector, record.embedding)
      : 0;
    const kwScore = keywordOverlapScore(query, `${record.title} ${record.content} ${record.tags.join(' ')}`);
    const score = queryVector.length > 0 && record.embedding.length > 0
      ? vectorScore * 0.72 + kwScore * 0.28
      : kwScore;
    return { record, score };
  });

  return scored
    .filter((item) => item.score > 0.14)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export function listUserMemories(userId: string): MemoryRecord[] {
  return db
    .getState()
    .memories.filter((m) => m.userId === userId)
    .map((m) => ({ ...m, embedding: [] })); // Omit heavy vectors from list payload
}

export function deleteUserMemory(userId: string, memoryId: string): boolean {
  let deleted = false;
  db.update((state) => {
    const before = state.memories.length;
    state.memories = state.memories.filter((m) => !(m.userId === userId && m.id === memoryId));
    deleted = state.memories.length < before;
  });
  return deleted;
}

export function clearUserMemories(userId: string, scope?: 'short_term' | 'long_term'): number {
  let removed = 0;
  db.update((state) => {
    const before = state.memories.length;
    state.memories = state.memories.filter((m) => {
      if (m.userId !== userId) return true;
      if (scope && m.scope !== scope) return true;
      return false;
    });
    removed = before - state.memories.length;
  });
  return removed;
}

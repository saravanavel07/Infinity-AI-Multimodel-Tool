import fs from 'fs';
import crypto from 'crypto';
import { DB_FILE, ensureDataDirectories } from './config.ts';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  passwordHash: string;
  createdAt: string;
}

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  model?: string;
  intent?: string;
  agentUsed?: string;
  attachments?: Array<{
    fileId: string;
    name: string;
    mimeType: string;
    size: number;
  }>;
  citations?: Array<{
    title: string;
    uri?: string;
    snippet?: string;
    sourceType: 'web' | 'memory' | 'document';
  }>;
  executionSummary?: Array<{
    stage: string;
    status: 'completed' | 'skipped' | 'retried' | 'awaiting_approval' | 'failed';
    detail: string;
    durationMs?: number;
  }>;
  validation?: {
    passed: boolean;
    groundedness: string;
    notes: string;
  };
  chartData?: {
    title: string;
    type: 'bar' | 'line';
    labels: string[];
    values: number[];
    unit?: string;
  };
}

export interface ConversationRecord {
  id: string;
  userId: string;
  title: string;
  model: string;
  responseMode: 'concise' | 'detailed';
  messages: ChatMessageRecord[];
  lastCheckpointStage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryRecord {
  id: string;
  userId: string;
  scope: 'short_term' | 'long_term';
  title: string;
  content: string;
  tags: string[];
  embedding: number[];
  sourceFile?: string;
  createdAt: string;
}

export interface UploadedFileRecord {
  id: string;
  userId: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  size: number;
  extractedText?: string;
  csvStats?: {
    rowCount: number;
    columnCount: number;
    columns: Array<{
      name: string;
      type: 'numeric' | 'categorical';
      min?: number;
      max?: number;
      mean?: number;
      missing: number;
      topValues?: Array<{ label: string; count: number }>;
    }>;
    chartSuggestion?: {
      title: string;
      type: 'bar' | 'line';
      labels: string[];
      values: number[];
    };
  };
  uploadedAt: string;
}

export interface EvaluationRecord {
  id: string;
  userId: string;
  conversationId: string;
  query: string;
  model: string;
  intent: string;
  agentUsed: string;
  latencyMs: number;
  validationPassed: boolean;
  groundedness: 'grounded' | 'partially_grounded' | 'general_knowledge';
  toolSuccess: boolean;
  createdAt: string;
}

export interface ApprovalRecord {
  id: string;
  userId: string;
  conversationId: string;
  actionType: string;
  description: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  userId: string;
  action: string;
  resource: string;
  status: 'ok' | 'denied' | 'error';
  timestamp: string;
}

interface DatabaseSchema {
  adminClaimedHash: string | null;
  users: UserRecord[];
  conversations: ConversationRecord[];
  memories: MemoryRecord[];
  files: UploadedFileRecord[];
  evaluations: EvaluationRecord[];
  approvals: ApprovalRecord[];
  auditLogs: AuditLogRecord[];
}

const DEFAULT_DB: DatabaseSchema = {
  adminClaimedHash: null,
  users: [],
  conversations: [],
  memories: [],
  files: [],
  evaluations: [],
  approvals: [],
  auditLogs: [],
};

let dbCache: DatabaseSchema | null = null;

function loadDb(): DatabaseSchema {
  if (dbCache) return dbCache;
  ensureDataDirectories();
  if (!fs.existsSync(DB_FILE)) {
    dbCache = structuredClone(DEFAULT_DB);
    saveDb();
    return dbCache;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    dbCache = {
      adminClaimedHash: parsed.adminClaimedHash ?? null,
      users: parsed.users ?? [],
      conversations: parsed.conversations ?? [],
      memories: parsed.memories ?? [],
      files: parsed.files ?? [],
      evaluations: parsed.evaluations ?? [],
      approvals: parsed.approvals ?? [],
      auditLogs: parsed.auditLogs ?? [],
    };
  } catch {
    dbCache = structuredClone(DEFAULT_DB);
  }
  return dbCache;
}

function saveDb(): void {
  if (!dbCache) return;
  ensureDataDirectories();
  const tmpPath = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(dbCache, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_FILE);
}

export const db = {
  getState(): DatabaseSchema {
    return loadDb();
  },

  update(mutator: (state: DatabaseSchema) => void): void {
    const state = loadDb();
    mutator(state);
    saveDb();
  },

  logAudit(userId: string, action: string, resource: string, status: 'ok' | 'denied' | 'error' = 'ok'): void {
    this.update((state) => {
      state.auditLogs.unshift({
        id: crypto.randomUUID(),
        userId,
        action,
        resource,
        status,
        timestamp: new Date().toISOString(),
      });
      if (state.auditLogs.length > 250) {
        state.auditLogs = state.auditLogs.slice(0, 250);
      }
    });
  },
};

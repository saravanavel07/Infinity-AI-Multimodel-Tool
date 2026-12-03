import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type Router } from 'express';
import multer from 'multer';
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
  UPLOAD_DIR,
  ensureDataDirectories,
  getProviderAvailability,
} from '../config.ts';
import {
  hashPassword,
  rateLimit,
  requireAuth,
  resolveSafePath,
  runSandboxedJavaScript,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type AuthenticatedRequest,
} from '../core/security.ts';
import { db, type ConversationRecord, type UploadedFileRecord } from '../store.ts';
import { getRegisteredModels } from '../ai/models/registry.ts';
import { generateWithAdapter, synthesizeSpeechWav, transcribeAudioFile } from '../ai/models/adapters.ts';
import {
  clearUserMemories,
  deleteUserMemory,
  listUserMemories,
  searchUserMemories,
  upsertMemoryEntry,
} from '../ai/memory/vectorStore.ts';
import { computeCsvAnalytics } from '../ai/tools/workspaceTools.ts';
import { executeInfinityWorkflow } from '../ai/graph/workflow.ts';
import { providerHealth } from '../ai/reliability/providerHealth.ts';
import { circuitBreaker } from '../ai/reliability/circuitBreaker.ts';
import { classifyProviderError } from '../ai/reliability/errorClassifier.ts';
import { streamManager } from '../ai/streaming/streamManager.ts';

ensureDataDirectories();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureDataDirectories();
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const textCodeExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.py', '.md', '.txt', '.csv', '.json', '.sql', '.yaml', '.yml']);
    if (ALLOWED_MIME_TYPES.has(file.mimetype) || textCodeExts.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype || ext}`));
    }
  },
});

export function createApiRouter(): Router {
  const router = express.Router();
  router.use(rateLimit(90, 60_000));

  // Health check
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'INFINITY AI Orchestration Engine',
      providers: getProviderAvailability(),
      timestamp: new Date().toISOString(),
    });
  });

  // Detailed provider & model health telemetry
  router.get('/health/providers', (_req, res) => {
    res.json({
      models: getRegisteredModels(),
      observedHealth: providerHealth.listAll(),
      circuits: circuitBreaker.snapshot(),
      timestamp: new Date().toISOString(),
    });
  });

  // Auth status
  router.get('/auth/status', (req, res) => {
    const state = db.getState();
    const envPasscodeConfigured = Boolean(process.env.AUTH_PASSCODE && process.env.AUTH_PASSCODE.trim().length > 0);
    const authHeader = req.headers.authorization;
    let currentUser = null;
    if (authHeader?.startsWith('Bearer ')) {
      currentUser = verifySessionToken(authHeader.slice(7).trim());
    }
    res.json({
      authenticated: Boolean(currentUser),
      user: currentUser,
      adminConfigured: envPasscodeConfigured || Boolean(state.adminClaimedHash),
      requiresFirstRunClaim: !envPasscodeConfigured && !state.adminClaimedHash,
    });
  });

  // Scoped workspace session (isolated userId, signed server-side Bearer token)
  router.post('/auth/workspace-session', (req, res) => {
    const requestedName = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
    const userId = `ws_${crypto.randomUUID().slice(0, 12)}`;
    const name = requestedName || 'Workspace Analyst';
    const email = `${userId}@workspace.local`;
    const token = signSessionToken({ userId, email, name, role: 'guest' });
    db.logAudit(userId, 'auth.workspace_session', 'session', 'ok');
    res.json({
      token,
      user: { userId, email, name, role: 'guest' },
    });
  });

  // First-run admin claim when AUTH_PASSCODE is not set in env
  router.post('/auth/claim-admin', (req, res) => {
    const envPasscode = process.env.AUTH_PASSCODE?.trim();
    if (envPasscode) {
      res.status(409).json({ error: 'Admin passcode is managed by server environment configuration.' });
      return;
    }
    const state = db.getState();
    if (state.adminClaimedHash) {
      res.status(409).json({ error: 'Workspace admin has already been claimed.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'admin@infinity.local';
    if (password.length < 8) {
      res.status(400).json({ error: 'Admin passcode must be at least 8 characters.' });
      return;
    }

    const passwordHash = hashPassword(password);
    const adminId = `adm_${crypto.randomUUID().slice(0, 10)}`;
    db.update((s) => {
      s.adminClaimedHash = passwordHash;
      s.users.push({
        id: adminId,
        email,
        name: 'Platform Administrator',
        role: 'admin',
        passwordHash,
        createdAt: new Date().toISOString(),
      });
    });

    const token = signSessionToken({ userId: adminId, email, name: 'Platform Administrator', role: 'admin' });
    db.logAudit(adminId, 'auth.claim_admin', 'admin', 'ok');
    res.json({ token, user: { userId: adminId, email, name: 'Platform Administrator', role: 'admin' } });
  });

  // Register account
  router.post('/auth/register', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !email.includes('@') || password.length < 8) {
      res.status(400).json({ error: 'Valid email and password (minimum 8 characters) are required.' });
      return;
    }

    const existing = db.getState().users.find((u) => u.email === email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const userId = `usr_${crypto.randomUUID().slice(0, 10)}`;
    const displayName = name || email.split('@')[0];
    const passwordHash = hashPassword(password);

    db.update((s) => {
      s.users.push({
        id: userId,
        email,
        name: displayName,
        role: 'member',
        passwordHash,
        createdAt: new Date().toISOString(),
      });
    });

    const token = signSessionToken({ userId, email, name: displayName, role: 'member' });
    db.logAudit(userId, 'auth.register', email, 'ok');
    res.status(201).json({ token, user: { userId, email, name: displayName, role: 'member' } });
  });

  // Login
  router.post('/auth/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!password) {
      res.status(400).json({ error: 'Password or passcode is required.' });
      return;
    }

    const envPasscode = process.env.AUTH_PASSCODE?.trim();
    if (envPasscode && password === envPasscode && (!email || email === 'admin@infinity.local')) {
      const adminId = 'admin_env';
      const token = signSessionToken({ userId: adminId, email: 'admin@infinity.local', name: 'Platform Administrator', role: 'admin' });
      db.logAudit(adminId, 'auth.login', 'admin_env', 'ok');
      res.json({ token, user: { userId: adminId, email: 'admin@infinity.local', name: 'Platform Administrator', role: 'admin' } });
      return;
    }

    const user = db.getState().users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      db.logAudit(email || 'unknown', 'auth.login', 'credentials', 'denied');
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signSessionToken({ userId: user.id, email: user.email, name: user.name, role: user.role });
    db.logAudit(user.id, 'auth.login', user.email, 'ok');
    res.json({ token, user: { userId: user.id, email: user.email, name: user.name, role: user.role } });
  });

  // Public model & modality availability catalog (no secrets exposed)
  router.get('/models', (_req, res) => {
    const avail = getProviderAvailability();
    res.json({
      models: getRegisteredModels(),
      modalities: {
        text: avail.gemini,
        vision: avail.gemini,
        pdf: avail.gemini,
        audioTranscription: avail.gemini,
        textToSpeech: avail.gemini,
        videoUnderstanding: avail.gemini,
        codeSandbox: true,
        csvAnalytics: true,
        vectorMemory: avail.gemini,
        webGrounding: avail.gemini,
      },
      qdrantConfigured: avail.qdrant,
    });
  });

  // Protected workspace routes
  router.use(requireAuth);

  // Conversations CRUD
  router.get('/conversations', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const convs = db
      .getState()
      .conversations.filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({
        id: c.id,
        title: c.title,
        model: c.model,
        responseMode: c.responseMode,
        messageCount: c.messages.length,
        lastCheckpointStage: c.lastCheckpointStage,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      }));
    res.json({ conversations: convs });
  });

  router.post('/conversations', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const title = typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim().slice(0, 120)
      : 'New Intelligence Session';
    const model = typeof req.body?.model === 'string' ? req.body.model : 'gemini-4-hydrogen';
    const responseMode = req.body?.responseMode === 'concise' ? 'concise' : 'detailed';

    const now = new Date().toISOString();
    const record: ConversationRecord = {
      id: crypto.randomUUID(),
      userId,
      title,
      model,
      responseMode,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };

    db.update((s) => {
      s.conversations.unshift(record);
    });
    res.status(201).json({ conversation: record });
  });

  router.get('/conversations/:id', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const conv = db.getState().conversations.find((c) => c.id === req.params.id && c.userId === userId);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ conversation: conv });
  });

  router.patch('/conversations/:id', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    let updated: ConversationRecord | null = null;
    db.update((s) => {
      const conv = s.conversations.find((c) => c.id === req.params.id && c.userId === userId);
      if (!conv) return;
      if (typeof req.body?.title === 'string' && req.body.title.trim()) {
        conv.title = req.body.title.trim().slice(0, 120);
      }
      if (typeof req.body?.model === 'string') {
        conv.model = req.body.model;
      }
      if (req.body?.responseMode === 'concise' || req.body?.responseMode === 'detailed') {
        conv.responseMode = req.body.responseMode;
      }
      conv.updatedAt = new Date().toISOString();
      updated = conv;
    });

    if (!updated) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ conversation: updated });
  });

  router.delete('/conversations/:id', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    let removed = false;
    db.update((s) => {
      const before = s.conversations.length;
      s.conversations = s.conversations.filter((c) => !(c.id === req.params.id && c.userId === userId));
      removed = s.conversations.length < before;
    });
    if (!removed) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    db.logAudit(userId, 'conversation.delete', req.params.id, 'ok');
    res.json({ deleted: true });
  });

  // General Synchronous REST Chat API
  router.post('/chat', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const requestedConvId = typeof req.body?.conversationId === 'string' ? req.body.conversationId : '';
    const selectedModel = typeof req.body?.model === 'string' && req.body.model.trim()
      ? req.body.model.trim()
      : 'gemini-3.1-flash-lite';
    const responseMode = req.body?.responseMode === 'concise' ? 'concise' : 'detailed';
    const useSearch = Boolean(req.body?.useSearch);
    const forcedAgent = typeof req.body?.forcedAgent === 'string' ? req.body.forcedAgent : undefined;

    if (!message) {
      res.status(400).json({ error: 'message is required.' });
      return;
    }

    const now = new Date().toISOString();
    let conversationId = requestedConvId;
    let conv = db.getState().conversations.find((c) => c.id === conversationId && c.userId === userId);
    if (!conv) {
      conversationId = crypto.randomUUID();
      conv = {
        id: conversationId,
        userId,
        title: message.slice(0, 64),
        model: selectedModel,
        responseMode,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
      db.update((s) => {
        s.conversations.unshift(conv!);
      });
    }

    const history = conv.messages
      .filter((m): m is typeof m & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    try {
      const result = await executeInfinityWorkflow({
        userId,
        conversationId,
        userQuery: message,
        history,
        selectedModel,
        responseMode,
        useSearch,
        forcedAgent,
      });

      if (result.error) {
        const status = result.error.httpStatus >= 400 ? result.error.httpStatus : 503;
        res.status(status).json({
          error: result.error.userMessage,
          category: result.error.category,
          attemptedModels: result.attemptedModels,
        });
        return;
      }

      const finishedAt = new Date().toISOString();
      db.update((s) => {
        const target = s.conversations.find((c) => c.id === conversationId && c.userId === userId);
        if (target) {
          target.messages.push(
            { id: crypto.randomUUID(), role: 'user', content: message, createdAt: now },
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: result.finalResponse,
              createdAt: finishedAt,
              model: result.selectedModel,
              intent: result.detectedIntent,
              agentUsed: result.agentUsed,
              citations: result.citations,
            },
          );
          target.updatedAt = finishedAt;
        }
      });

      res.json({
        conversationId,
        response: result.finalResponse,
        model: result.selectedModel,
        failoverUsed: result.failoverUsed,
        attemptedModels: result.attemptedModels,
        intent: result.detectedIntent,
        agent: result.agentUsed,
        citations: result.citations,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      const classified = classifyProviderError(err);
      res.status(classified.httpStatus >= 400 ? classified.httpStatus : 503).json({
        error: classified.userMessage,
        category: classified.category,
      });
    }
  });

  // Streaming LangGraph Orchestration Chat Endpoint (SSE)
  router.post('/chat/stream', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    let conversationId = typeof req.body?.conversationId === 'string' ? req.body.conversationId : '';
    const fileIds = Array.isArray(req.body?.fileIds) ? req.body.fileIds.filter((x: unknown): x is string => typeof x === 'string') : [];
    const selectedModel = typeof req.body?.model === 'string' && req.body.model.trim()
      ? req.body.model.trim()
      : 'gemini-3.1-flash-lite';
    const responseMode = req.body?.responseMode === 'concise' ? 'concise' : 'detailed';
    const useSearch = Boolean(req.body?.useSearch);
    const forcedAgent = typeof req.body?.forcedAgent === 'string' ? req.body.forcedAgent : undefined;
    const editMessageId = typeof req.body?.editMessageId === 'string' ? req.body.editMessageId : undefined;

    if (!message && fileIds.length === 0) {
      res.status(400).json({ error: 'Provide a message or attach a file to run the workflow.' });
      return;
    }

    const slot = streamManager.acquireStreamSlot({
      userId,
      conversationId: conversationId || 'new',
      message,
      fileIds,
    });
    if (!slot.allowed) {
      res.status(409).json({ error: slot.reason });
      return;
    }

    const requestId = slot.requestId;
    const streamAbortController = new AbortController();
    const effectiveConvKey = conversationId || 'new';

    res.on('close', () => {
      if (!res.writableEnded) {
        streamAbortController.abort();
      }
      streamManager.releaseStreamSlot(userId, effectiveConvKey, requestId);
    });

    // Ensure or create conversation owned by userId
    const now = new Date().toISOString();
    let conv = db.getState().conversations.find((c) => c.id === conversationId && c.userId === userId);
    if (!conv) {
      conversationId = crypto.randomUUID();
      const newConv: ConversationRecord = {
        id: conversationId,
        userId,
        title: (message || 'Multimodal Analysis').slice(0, 64),
        model: selectedModel,
        responseMode,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
      db.update((s) => {
        s.conversations.unshift(newConv);
      });
      conv = newConv;
    }

    // Prepare attachment metadata
    const allFiles = db.getState().files;
    const attachedFiles = fileIds
      .map((fid: string) => allFiles.find((f) => f.id === fid && f.userId === userId))
      .filter((f: UploadedFileRecord | undefined): f is UploadedFileRecord => Boolean(f))
      .map((f: UploadedFileRecord) => ({
        fileId: f.id,
        name: f.originalName,
        mimeType: f.mimeType,
        size: f.size,
      }));

    const userMsgId = crypto.randomUUID();
    db.update((s) => {
      const target = s.conversations.find((c) => c.id === conversationId && c.userId === userId);
      if (!target) return;
      if (editMessageId) {
        const idx = target.messages.findIndex((m) => m.id === editMessageId);
        if (idx !== -1) {
          target.messages = target.messages.slice(0, idx);
        }
      }
      if (target.messages.length === 0 && message) {
        target.title = message.slice(0, 64);
      }
      target.model = selectedModel;
      target.responseMode = responseMode;
      target.messages.push({
        id: userMsgId,
        role: 'user',
        content: message || 'Analyze the attached workspace file(s).',
        createdAt: now,
        attachments: attachedFiles.length > 0 ? attachedFiles : undefined,
      });
      target.updatedAt = now;
    });

    const refreshedConv = db.getState().conversations.find((c) => c.id === conversationId && c.userId === userId)!;
    const history = refreshedConv.messages
      .slice(0, -1)
      .filter((m): m is typeof m & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Request-Id', requestId);
    res.flushHeaders?.();

    const sendEvent = (eventName: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    sendEvent('init', { conversationId, userMessageId: userMsgId, requestId });

    try {
      const result = await executeInfinityWorkflow({
        userId,
        conversationId,
        userQuery: message || 'Analyze the attached workspace file(s).',
        history,
        fileIds,
        selectedModel,
        responseMode,
        useSearch,
        forcedAgent,
        signal: streamAbortController.signal,
        onStage: (stage) => sendEvent('stage', stage),
        onFailover: (info) => sendEvent('failover', info),
        onToken: (token) => sendEvent('token', { text: token }),
      });

      const finishedAt = new Date().toISOString();

      if (result.error) {
        if (result.interruptedAfterPartial && result.partialResponse) {
          const partialMsgId = crypto.randomUUID();
          db.update((s) => {
            const target = s.conversations.find((c) => c.id === conversationId && c.userId === userId);
            if (target) {
              target.messages.push({
                id: partialMsgId,
                role: 'assistant',
                content: result.partialResponse,
                createdAt: finishedAt,
                model: result.selectedModel,
                intent: result.detectedIntent,
                agentUsed: result.agentUsed,
                executionSummary: result.executionSummary,
                validation: {
                  passed: false,
                  groundedness: 'general_knowledge',
                  notes: result.error?.userMessage || 'Stream interrupted after partial output.',
                },
              });
              target.updatedAt = finishedAt;
            }
          });
          sendEvent('interrupted', {
            conversationId,
            assistantMessageId: partialMsgId,
            partialPreserved: true,
            model: result.selectedModel,
            message: result.error.userMessage,
            httpStatus: result.error.httpStatus,
          });
          return;
        }

        db.logAudit(userId, 'chat.stream', conversationId, 'error');
        sendEvent('error', {
          error: result.error.userMessage,
          httpStatus: result.error.httpStatus,
          category: result.error.category,
          attemptedModels: result.attemptedModels,
          conversationId,
          retryable: true,
        });
        return;
      }

      const assistantMsgId = crypto.randomUUID();

      db.update((s) => {
        const target = s.conversations.find((c) => c.id === conversationId && c.userId === userId);
        if (target) {
          target.messages.push({
            id: assistantMsgId,
            role: 'assistant',
            content: result.finalResponse,
            createdAt: finishedAt,
            model: result.selectedModel,
            intent: result.detectedIntent,
            agentUsed: result.agentUsed,
            citations: result.citations,
            executionSummary: result.executionSummary,
            validation: result.validation,
            chartData: result.chartData,
          });
          target.lastCheckpointStage = 'Final Response';
          target.updatedAt = finishedAt;
        }
        s.evaluations.unshift({
          id: crypto.randomUUID(),
          userId,
          conversationId,
          query: (message || 'Multimodal input').slice(0, 140),
          model: result.selectedModel,
          intent: result.detectedIntent,
          agentUsed: result.agentUsed,
          latencyMs: result.latencyMs,
          validationPassed: result.validation.passed,
          groundedness: result.validation.groundedness,
          toolSuccess: true,
          createdAt: finishedAt,
        });
        if (s.evaluations.length > 200) {
          s.evaluations = s.evaluations.slice(0, 200);
        }
      });

      sendEvent('complete', {
        conversationId,
        assistantMessageId: assistantMsgId,
        requestId,
        model: result.selectedModel,
        failoverUsed: result.failoverUsed,
        attemptedModels: result.attemptedModels,
        intent: result.detectedIntent,
        agentUsed: result.agentUsed,
        citations: result.citations,
        chartData: result.chartData,
        validation: result.validation,
        executionSummary: result.executionSummary,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      const classified = classifyProviderError(err);
      db.logAudit(userId, 'chat.stream', conversationId, 'error');
      sendEvent('error', {
        error: classified.userMessage,
        httpStatus: classified.httpStatus,
        category: classified.category,
        conversationId,
        retryable: classified.retryable,
      });
    } finally {
      streamManager.releaseStreamSlot(userId, effectiveConvKey, requestId);
      res.end();
    }
  });

  // Multimodal File Upload & Processing
  router.post('/files/upload', (req: AuthenticatedRequest, res) => {
    upload.single('file')(req, res, async (err) => {
      if (err) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file provided.' });
        return;
      }

      const userId = req.user!.userId;
      const safePath = resolveSafePath(UPLOAD_DIR, req.file.filename);
      const ext = path.extname(req.file.originalname).toLowerCase();
      const indexIntoMemory = req.body?.indexMemory === 'true';

      let extractedText = '';
      let csvStats: UploadedFileRecord['csvStats'] | undefined;

      try {
        const textExtensions = new Set(['.txt', '.md', '.json', '.js', '.ts', '.tsx', '.jsx', '.py', '.sql', '.yaml', '.yml', '.csv']);
        if (req.file.mimetype.startsWith('text/') || req.file.mimetype === 'application/json' || textExtensions.has(ext)) {
          extractedText = fs.readFileSync(safePath, 'utf8').slice(0, 100_000);
          if (ext === '.csv' || req.file.mimetype.includes('csv')) {
            csvStats = computeCsvAnalytics(extractedText, req.file.originalname);
          }
        } else if (req.file.mimetype.startsWith('audio/')) {
          const base64 = fs.readFileSync(safePath).toString('base64');
          try {
            extractedText = await transcribeAudioFile(base64, req.file.mimetype);
          } catch {
            extractedText = '';
          }
        }
      } catch {
        extractedText = '';
      }

      const fileRecord: UploadedFileRecord = {
        id: crypto.randomUUID(),
        userId,
        originalName: req.file.originalname,
        storedName: req.file.filename,
        mimeType: req.file.mimetype || 'application/octet-stream',
        size: req.file.size,
        extractedText: extractedText || undefined,
        csvStats,
        uploadedAt: new Date().toISOString(),
      };

      db.update((s) => {
        s.files.unshift(fileRecord);
      });

      if (indexIntoMemory && extractedText) {
        await upsertMemoryEntry({
          userId,
          scope: 'long_term',
          title: `Document: ${fileRecord.originalName}`,
          content: extractedText.slice(0, 3000),
          tags: ['uploaded-document', ext.replace('.', '') || 'file'],
          sourceFile: fileRecord.originalName,
        });
      }

      db.logAudit(userId, 'file.upload', fileRecord.originalName, 'ok');
      res.status(201).json({ file: fileRecord });
    });
  });

  router.get('/files', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const files = db.getState().files.filter((f) => f.userId === userId);
    res.json({ files });
  });

  router.delete('/files/:id', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const file = db.getState().files.find((f) => f.id === req.params.id && f.userId === userId);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    try {
      const safePath = resolveSafePath(UPLOAD_DIR, file.storedName);
      if (fs.existsSync(safePath)) fs.unlinkSync(safePath);
    } catch {
      // Ignore unlink error
    }
    db.update((s) => {
      s.files = s.files.filter((f) => !(f.id === req.params.id && f.userId === userId));
    });
    db.logAudit(userId, 'file.delete', file.originalName, 'ok');
    res.json({ deleted: true });
  });

  // Audio Transcription & TTS
  router.post('/audio/transcribe', (req: AuthenticatedRequest, res) => {
    upload.single('audio')(req, res, async (err) => {
      if (err) {
        res.status(400).json({ error: err.message });
        return;
      }
      try {
        let base64 = '';
        let mimeType = 'audio/webm';
        if (req.file) {
          const safePath = resolveSafePath(UPLOAD_DIR, req.file.filename);
          base64 = fs.readFileSync(safePath).toString('base64');
          mimeType = req.file.mimetype || 'audio/webm';
          fs.unlinkSync(safePath);
        } else if (typeof req.body?.base64Audio === 'string') {
          base64 = req.body.base64Audio;
          mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/webm';
        } else {
          res.status(400).json({ error: 'Audio payload required.' });
          return;
        }
        const transcript = await transcribeAudioFile(base64, mimeType);
        res.json({ transcript });
      } catch (e) {
        const classified = classifyProviderError(e);
        res.status(classified.httpStatus >= 400 ? classified.httpStatus : 500).json({ error: classified.userMessage });
      }
    });
  });

  router.post('/audio/tts', async (req: AuthenticatedRequest, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voice = typeof req.body?.voice === 'string' ? req.body.voice : 'Kore';
    if (!text) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }
    try {
      const audioBase64 = await synthesizeSpeechWav(text, voice);
      res.json({ audioBase64, mimeType: 'audio/wav' });
    } catch (e) {
      const classified = classifyProviderError(e);
      res.status(classified.httpStatus >= 400 ? classified.httpStatus : 500).json({ error: classified.userMessage });
    }
  });

  // Vector Memory & RAG
  router.get('/memory', (req: AuthenticatedRequest, res) => {
    const memories = listUserMemories(req.user!.userId);
    res.json({ memories });
  });

  router.post('/memory', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    const scope = req.body?.scope === 'short_term' ? 'short_term' : 'long_term';
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.filter((t: unknown): t is string => typeof t === 'string').slice(0, 8)
      : [];

    if (!title || !content) {
      res.status(400).json({ error: 'Title and content are required.' });
      return;
    }

    const record = await upsertMemoryEntry({ userId, scope, title, content, tags });
    db.logAudit(userId, 'memory.upsert', title, 'ok');
    res.status(201).json({ memory: { ...record, embedding: [] } });
  });

  router.post('/memory/search', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }
    const hits = await searchUserMemories(userId, query, 6);
    res.json({
      results: hits.map((h) => ({
        score: Number(h.score.toFixed(3)),
        memory: { ...h.record, embedding: [] },
      })),
    });
  });

  router.delete('/memory/:id', (req: AuthenticatedRequest, res) => {
    const deleted = deleteUserMemory(req.user!.userId, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Memory entry not found.' });
      return;
    }
    db.logAudit(req.user!.userId, 'memory.delete', req.params.id, 'ok');
    res.json({ deleted: true });
  });

  router.delete('/memory', (req: AuthenticatedRequest, res) => {
    const scope = req.query.scope === 'short_term' || req.query.scope === 'long_term' ? req.query.scope : undefined;
    const removed = clearUserMemories(req.user!.userId, scope);
    db.logAudit(req.user!.userId, 'memory.clear', scope || 'all', 'ok');
    res.json({ removed });
  });

  // Controlled Coding Sandbox
  router.post('/agents/sandbox', (req: AuthenticatedRequest, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    if (!code.trim()) {
      res.status(400).json({ error: 'JavaScript code is required.' });
      return;
    }
    const result = runSandboxedJavaScript(code);
    db.logAudit(req.user!.userId, 'agent.sandbox_js', 'vm_sandbox', result.success ? 'ok' : 'error');
    res.json(result);
  });

  // Model Comparison
  router.post('/agents/compare', async (req: AuthenticatedRequest, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const modelIds: string[] = Array.isArray(req.body?.modelIds)
      ? req.body.modelIds.filter((m: unknown): m is string => typeof m === 'string')
      : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];

    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required for model comparison.' });
      return;
    }

    const targets = modelIds.slice(0, 3);
    const comparisons = await Promise.all(
      targets.map(async (modelId: string) => {
        const started = Date.now();
        try {
          const out = await generateWithAdapter({
            modelId,
            systemInstruction: 'Provide an accurate, well-structured answer to the prompt.',
            prompt,
            thinkingLevel: 'medium',
          });
          return {
            modelId,
            status: 'ok' as const,
            latencyMs: Date.now() - started,
            text: out.text,
            charCount: out.text.length,
          };
        } catch (err) {
          const classified = classifyProviderError(err);
          return {
            modelId,
            status: 'error' as const,
            latencyMs: Date.now() - started,
            text: '',
            error: classified.userMessage,
            charCount: 0,
          };
        }
      }),
    );

    res.json({ comparisons });
  });

  // Human-in-the-loop Approvals Queue
  router.get('/approvals', (req: AuthenticatedRequest, res) => {
    const approvals = db.getState().approvals.filter((a) => a.userId === req.user!.userId);
    res.json({ approvals });
  });

  router.post('/approvals', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const actionType = typeof req.body?.actionType === 'string' ? req.body.actionType : 'workflow_action';
    const description = typeof req.body?.description === 'string' ? req.body.description : 'Pending approval action';
    const conversationId = typeof req.body?.conversationId === 'string' ? req.body.conversationId : 'workspace';
    const payload = typeof req.body?.payload === 'object' && req.body.payload !== null ? req.body.payload : {};

    const record = {
      id: crypto.randomUUID(),
      userId,
      conversationId,
      actionType,
      description,
      payload,
      status: 'pending' as const,
      createdAt: new Date().toISOString(),
    };
    db.update((s) => {
      s.approvals.unshift(record);
    });
    res.status(201).json({ approval: record });
  });

  router.post('/approvals/:id/decide', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
    let targetAction: { actionType: string; payload: Record<string, unknown> } | null = null;

    db.update((s) => {
      const rec = s.approvals.find((a) => a.id === req.params.id && a.userId === userId);
      if (rec && rec.status === 'pending') {
        rec.status = decision;
        targetAction = { actionType: rec.actionType, payload: rec.payload };
      }
    });

    if (!targetAction) {
      res.status(404).json({ error: 'Pending approval not found.' });
      return;
    }

    if (decision === 'approved' && (targetAction as { actionType: string }).actionType === 'clear_long_term_memory') {
      clearUserMemories(userId, 'long_term');
    }

    db.logAudit(userId, `approval.${decision}`, req.params.id, 'ok');
    res.json({ status: decision });
  });

  // Analytics & Evaluation Suite
  router.get('/analytics', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const state = db.getState();
    const userConvs = state.conversations.filter((c) => c.userId === userId);
    const userEvals = state.evaluations.filter((e) => e.userId === userId);
    const userMemories = state.memories.filter((m) => m.userId === userId);
    const userFiles = state.files.filter((f) => f.userId === userId);
    const userAudits = state.auditLogs.filter((a) => a.userId === userId).slice(0, 20);

    const totalMessages = userConvs.reduce((acc, c) => acc + c.messages.length, 0);
    const avgLatencyMs = userEvals.length > 0
      ? Math.round(userEvals.reduce((acc, e) => acc + e.latencyMs, 0) / userEvals.length)
      : 0;
    const validationPassRate = userEvals.length > 0
      ? Math.round((userEvals.filter((e) => e.validationPassed).length / userEvals.length) * 100)
      : 100;

    const intentCounts: Record<string, number> = {};
    const agentCounts: Record<string, number> = {};
    for (const ev of userEvals) {
      intentCounts[ev.intent] = (intentCounts[ev.intent] || 0) + 1;
      agentCounts[ev.agentUsed] = (agentCounts[ev.agentUsed] || 0) + 1;
    }

    res.json({
      summary: {
        conversations: userConvs.length,
        messages: totalMessages,
        memories: userMemories.length,
        files: userFiles.length,
        evaluationsCount: userEvals.length,
        avgLatencyMs,
        validationPassRate,
      },
      intentCounts,
      agentCounts,
      recentEvaluations: userEvals.slice(0, 15),
      auditLogs: userAudits,
    });
  });

  router.post('/evaluate', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.userId;
    const query = typeof req.body?.query === 'string' && req.body.query.trim()
      ? req.body.query.trim()
      : 'Summarize how LangGraph conditional edges and checkpointing improve reliability.';
    const model = typeof req.body?.model === 'string' && req.body.model.trim()
      ? req.body.model.trim()
      : 'gemini-3.1-flash-lite';

    try {
      const result = await executeInfinityWorkflow({
        userId,
        conversationId: `eval_${crypto.randomUUID().slice(0, 8)}`,
        userQuery: query,
        history: [],
        selectedModel: model,
        responseMode: 'concise',
      });

      if (result.error) {
        res.status(result.error.httpStatus >= 400 ? result.error.httpStatus : 503).json({
          error: result.error.userMessage,
          category: result.error.category,
        });
        return;
      }

      const evalRecord = {
        id: crypto.randomUUID(),
        userId,
        conversationId: 'evaluation_suite',
        query: query.slice(0, 140),
        model: result.selectedModel,
        intent: result.detectedIntent,
        agentUsed: result.agentUsed,
        latencyMs: result.latencyMs,
        validationPassed: result.validation.passed,
        groundedness: result.validation.groundedness,
        toolSuccess: true,
        createdAt: new Date().toISOString(),
      };

      db.update((s) => {
        s.evaluations.unshift(evalRecord);
      });

      res.json({ evaluation: evalRecord, responsePreview: result.finalResponse, stages: result.executionSummary });
    } catch (err) {
      const classified = classifyProviderError(err);
      res.status(classified.httpStatus >= 400 ? classified.httpStatus : 500).json({ error: classified.userMessage });
    }
  });

  return router;
}

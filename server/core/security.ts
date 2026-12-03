import crypto from 'crypto';
import path from 'path';
import vm from 'vm';
import type { Request, Response, NextFunction } from 'express';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_SECRET;
}

export interface SessionPayload {
  userId: string;
  email: string;
  name: string;
  role: 'admin' | 'member' | 'guest';
  exp: number;
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>, ttlSeconds = 86400): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.userId || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function resolveSafePath(baseDir: string, unsafeFilename: string): string {
  const resolvedBase = path.resolve(baseDir);
  const sanitizedName = path.basename(unsafeFilename);
  const resolvedTarget = path.resolve(resolvedBase, sanitizedName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolvedTarget;
}

export interface AuthenticatedRequest extends Request {
  user?: SessionPayload;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Provide a valid Bearer token.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Session expired or invalid.' });
    return;
  }
  req.user = session;
  next();
}

// In-memory sliding-window rate limiter
const rateBuckets = new Map<string, number[]>();

export function rateLimit(maxRequests = 60, windowMs = 60_000) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const history = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
    if (history.length >= maxRequests) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait before retrying.' });
      return;
    }
    history.push(now);
    rateBuckets.set(key, history);
    next();
  };
}

export interface SandboxExecutionResult {
  success: boolean;
  output: string;
  logs: string[];
  durationMs: number;
  error?: string;
}

export function runSandboxedJavaScript(code: string): SandboxExecutionResult {
  const start = Date.now();
  const logs: string[] = [];

  if (code.length > 15_000) {
    return {
      success: false,
      output: '',
      logs: [],
      durationMs: 0,
      error: 'Code exceeds sandbox limit (15,000 characters).',
    };
  }

  const forbiddenPattern = /\b(process|require|import|global|globalThis|fetch|XMLHttpRequest|WebSocket|eval|Function)\b/;
  if (forbiddenPattern.test(code)) {
    return {
      success: false,
      output: '',
      logs: [],
      durationMs: 0,
      error: 'Blocked identifier detected. Sandbox permits pure computation and data transforms only.',
    };
  }

  const sandbox = {
    console: {
      log: (...args: unknown[]) => {
        if (logs.length < 50) {
          logs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
        }
      },
    },
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Date,
    RegExp,
    Map,
    Set,
  };

  try {
    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });
    const script = new vm.Script(`"use strict";\n${code}`);
    const result = script.runInContext(context, { timeout: 800 });
    return {
      success: true,
      output: result === undefined ? '' : typeof result === 'object' ? JSON.stringify(result, null, 2) : String(result),
      logs,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    return {
      success: false,
      output: '',
      logs,
      durationMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Execution failed',
    };
  }
}

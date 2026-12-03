import crypto from 'crypto';

interface ActiveRequestEntry {
  requestId: string;
  userId: string;
  conversationId: string;
  promptHash: string;
  startedAt: number;
}

export class StreamManager {
  private activeByConversation = new Map<string, ActiveRequestEntry>();

  computePromptHash(message: string, fileIds: string[]): string {
    return crypto
      .createHash('sha256')
      .update(`${message}::${fileIds.slice().sort().join(',')}`)
      .digest('hex')
      .slice(0, 16);
  }

  acquireStreamSlot(params: {
    userId: string;
    conversationId: string;
    message: string;
    fileIds: string[];
  }): { allowed: true; requestId: string } | { allowed: false; reason: string } {
    const key = `${params.userId}:${params.conversationId || 'new'}`;
    const existing = this.activeByConversation.get(key);
    const promptHash = this.computePromptHash(params.message, params.fileIds);

    if (existing) {
      const ageMs = Date.now() - existing.startedAt;
      if (ageMs < 60_000) {
        if (existing.promptHash === promptHash) {
          return {
            allowed: false,
            reason: 'A duplicate request for this message is already in progress.',
          };
        }
        return {
          allowed: false,
          reason: 'Please wait for the active response in this conversation to finish or stop generation first.',
        };
      }
      // Clean stale lock older than 60s
      this.activeByConversation.delete(key);
    }

    const requestId = `req_${crypto.randomUUID().slice(0, 12)}`;
    this.activeByConversation.set(key, {
      requestId,
      userId: params.userId,
      conversationId: params.conversationId || 'new',
      promptHash,
      startedAt: Date.now(),
    });

    return { allowed: true, requestId };
  }

  releaseStreamSlot(userId: string, conversationId: string, requestId: string): void {
    const key = `${userId}:${conversationId || 'new'}`;
    const current = this.activeByConversation.get(key);
    if (current && current.requestId === requestId) {
      this.activeByConversation.delete(key);
    }
  }
}

export const streamManager = new StreamManager();

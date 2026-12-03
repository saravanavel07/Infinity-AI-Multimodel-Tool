import { GoogleGenAI, ThinkingLevel, type Part } from '@google/genai';
import { getModelInfo, type RegisteredModel } from './registry.ts';
import type { InputModality } from './capabilities.ts';

let sharedAi: GoogleGenAI | null = null;
let sharedTtsAi: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error('GEMINI_API_KEY is not configured in server secrets.') as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAi;
}

export function getGeminiTtsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error('GEMINI_API_KEY is not configured in server secrets.') as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  if (!sharedTtsAi) {
    sharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedTtsAi;
}

export interface MultimodalPartInput {
  mimeType: string;
  base64Data: string;
}

export interface AdapterGenerateRequest {
  modelId: string;
  systemInstruction: string;
  prompt: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: MultimodalPartInput[];
  requiredModalities?: InputModality[];
  useSearch?: boolean;
  thinkingLevel?: 'low' | 'medium' | 'high';
  timeoutMs?: number;
  signal?: AbortSignal;
  onToken?: (chunk: string) => void;
}

export interface AdapterGenerateResult {
  text: string;
  citations: Array<{ title: string; uri?: string; sourceType: 'web' }>;
  modelUsed: string;
  provider: string;
}

function mapThinkingLevel(level?: 'low' | 'medium' | 'high'): ThinkingLevel {
  if (level === 'low') return ThinkingLevel.LOW;
  if (level === 'medium') return ThinkingLevel.MEDIUM;
  return ThinkingLevel.HIGH;
}

function createTimeoutController(timeoutMs: number, parentSignal?: AbortSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const err = new Error(`Provider request timed out after ${timeoutMs}ms`) as Error & { status?: number };
    err.status = 408;
    controller.abort(err);
  }, timeoutMs);

  const onParentAbort = () => {
    const err = new Error('Cancelled by client');
    err.name = 'AbortError';
    controller.abort(err);
  };
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    },
  };
}

function assertSupportsModalities(modelMeta: RegisteredModel, attachments?: MultimodalPartInput[]) {
  if (!attachments || attachments.length === 0) return;
  for (const att of attachments) {
    const mime = att.mimeType.toLowerCase();
    let reqModality: InputModality = 'text';
    if (mime.startsWith('image/')) reqModality = 'image';
    else if (mime === 'application/pdf') reqModality = 'pdf';
    else if (mime.startsWith('audio/')) reqModality = 'audio';
    else if (mime.startsWith('video/')) reqModality = 'video';

    if (!modelMeta.inputModalities.includes(reqModality)) {
      const err = new Error(
        `Model "${modelMeta.label}" does not support ${reqModality} input modality.`,
      ) as Error & { status?: number };
      err.status = 400;
      throw err;
    }
  }
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number, parentSignal?: AbortSignal): Promise<T> {
  if (parentSignal?.aborted) {
    const err = new Error('Cancelled by client');
    err.name = 'AbortError';
    throw err;
  }

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`Request timeout exceeded (${timeoutMs}ms)`) as Error & { status?: number };
      err.status = 408;
      reject(err);
    }, timeoutMs);

    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Cancelled by client');
      err.name = 'AbortError';
      reject(err);
    };

    parentSignal?.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        clearTimeout(timer);
        parentSignal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        parentSignal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

// Single-attempt adapter invocation (retries are owned cleanly by LangGraph / recovery orchestrator)
export async function generateWithAdapter(req: AdapterGenerateRequest): Promise<AdapterGenerateResult> {
  const modelMeta = getModelInfo(req.modelId);
  if (!modelMeta) {
    const err = new Error(`Unknown model identifier: ${req.modelId}`) as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  if (modelMeta.status === 'unconfigured') {
    const err = new Error(
      `Model "${modelMeta.label}" is not configured on the server (${modelMeta.statusReason}).`,
    ) as Error & { status?: number };
    err.status = 401;
    throw err;
  }

  assertSupportsModalities(modelMeta, req.attachments);

  const timeoutMs = req.timeoutMs ?? modelMeta.timeoutMs;

  if (modelMeta.provider === 'gemini') {
    const ai = getGeminiClient();
    const contents: Array<{ role: 'user' | 'model'; parts: Part[] }> = [];

    if (req.history && req.history.length > 0) {
      for (const msg of req.history.slice(-10)) {
        contents.push({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        });
      }
    }

    const userParts: Part[] = [];
    if (req.attachments) {
      for (const att of req.attachments) {
        userParts.push({
          inlineData: {
            mimeType: att.mimeType,
            data: att.base64Data,
          },
        });
      }
    }
    userParts.push({ text: req.prompt });
    contents.push({ role: 'user', parts: userParts });

    const config: Record<string, unknown> = {
      systemInstruction: req.systemInstruction,
    };

    if (req.modelId === 'gemini-4-hydrogen') {
      config.thinkingConfig = {
        thinkingLevel: req.thinkingLevel === 'high' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
      };
    }

    if (req.useSearch && modelMeta.capabilities.includes('search_grounding')) {
      config.tools = [{ googleSearch: {} }];
    }

    if (req.onToken) {
      const stream = await runWithTimeout(
        ai.models.generateContentStream({
          model: req.modelId,
          contents,
          config,
        }),
        timeoutMs,
        req.signal,
      );

      let fullText = '';
      const citationsMap = new Map<string, { title: string; uri?: string; sourceType: 'web' }>();

      for await (const chunk of stream) {
        if (req.signal?.aborted) {
          const abortErr = new Error('Cancelled by client');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const piece = chunk.text ?? '';
        if (piece) {
          fullText += piece;
          req.onToken(piece);
        }
        const groundingChunks = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
        if (Array.isArray(groundingChunks)) {
          for (const gc of groundingChunks) {
            if (gc.web?.uri) {
              citationsMap.set(gc.web.uri, {
                title: gc.web.title || gc.web.uri,
                uri: gc.web.uri,
                sourceType: 'web',
              });
            }
          }
        }
      }

      return {
        text: fullText,
        citations: Array.from(citationsMap.values()),
        modelUsed: req.modelId,
        provider: 'gemini',
      };
    }

    const response = await runWithTimeout(
      ai.models.generateContent({
        model: req.modelId,
        contents,
        config,
      }),
      timeoutMs,
      req.signal,
    );

    const citations: Array<{ title: string; uri?: string; sourceType: 'web' }> = [];
    const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
    if (Array.isArray(groundingChunks)) {
      for (const gc of groundingChunks) {
        if (gc.web?.uri) {
          citations.push({
            title: gc.web.title || gc.web.uri,
            uri: gc.web.uri,
            sourceType: 'web',
          });
        }
      }
    }

    return {
      text: response.text ?? '',
      citations,
      modelUsed: req.modelId,
      provider: 'gemini',
    };
  }

  const tc = createTimeoutController(timeoutMs, req.signal);
  try {
    if (modelMeta.provider === 'openai') {
      const apiKey = process.env.OPENAI_API_KEY!;
      const userContent: unknown =
        req.attachments && req.attachments.some((a) => a.mimeType.startsWith('image/'))
          ? [
              { type: 'text', text: req.prompt },
              ...req.attachments
                .filter((a) => a.mimeType.startsWith('image/'))
                .map((a) => ({
                  type: 'image_url',
                  image_url: { url: `data:${a.mimeType};base64,${a.base64Data}` },
                })),
            ]
          : req.prompt;

      const messages = [
        { role: 'system', content: req.systemInstruction },
        ...(req.history || []).slice(-10).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: userContent },
      ];
      const resp = await fetch(modelMeta.apiEndpoint, {
        method: 'POST',
        signal: tc.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model: req.modelId, messages }),
      });
      if (!resp.ok) {
        const err = new Error(`OpenAI adapter error (${resp.status}): ${await resp.text()}`) as Error & {
          status?: number;
          headers?: Record<string, string>;
        };
        err.status = resp.status;
        err.headers = { 'retry-after': resp.headers.get('retry-after') || '' };
        throw err;
      }
      const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = data.choices?.[0]?.message?.content ?? '';
      if (req.onToken && text) req.onToken(text);
      return { text, citations: [], modelUsed: req.modelId, provider: 'openai' };
    }

    if (modelMeta.provider === 'anthropic') {
      const apiKey = process.env.ANTHROPIC_API_KEY!;
      const messages = [
        ...(req.history || []).slice(-10).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: req.prompt },
      ];
      const resp = await fetch(modelMeta.apiEndpoint, {
        method: 'POST',
        signal: tc.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: req.modelId,
          max_tokens: 2048,
          system: req.systemInstruction,
          messages,
        }),
      });
      if (!resp.ok) {
        const err = new Error(`Anthropic adapter error (${resp.status}): ${await resp.text()}`) as Error & {
          status?: number;
        };
        err.status = resp.status;
        throw err;
      }
      const data = (await resp.json()) as { content?: Array<{ text?: string }> };
      const text = data.content?.[0]?.text ?? '';
      if (req.onToken && text) req.onToken(text);
      return { text, citations: [], modelUsed: req.modelId, provider: 'anthropic' };
    }

    if (modelMeta.provider === 'huggingface') {
      const apiKey = process.env.HUGGINGFACE_API_KEY!;
      const resp = await fetch(modelMeta.apiEndpoint, {
        method: 'POST',
        signal: tc.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: req.modelId,
          messages: [
            { role: 'system', content: req.systemInstruction },
            ...(req.history || []).slice(-6).map((m) => ({ role: m.role, content: m.content })),
            { role: 'user', content: req.prompt },
          ],
        }),
      });
      if (!resp.ok) {
        const err = new Error(`Hugging Face adapter error (${resp.status}): ${await resp.text()}`) as Error & {
          status?: number;
        };
        err.status = resp.status;
        throw err;
      }
      const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = data.choices?.[0]?.message?.content ?? '';
      if (req.onToken && text) req.onToken(text);
      return { text, citations: [], modelUsed: req.modelId, provider: 'huggingface' };
    }

    if (modelMeta.provider === 'ollama') {
      const resp = await fetch(modelMeta.apiEndpoint, {
        method: 'POST',
        signal: tc.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: req.modelId,
          stream: false,
          messages: [
            { role: 'system', content: req.systemInstruction },
            ...(req.history || []).slice(-6).map((m) => ({ role: m.role, content: m.content })),
            { role: 'user', content: req.prompt },
          ],
        }),
      });
      if (!resp.ok) {
        const err = new Error(`Ollama adapter error (${resp.status}): ${await resp.text()}`) as Error & {
          status?: number;
        };
        err.status = resp.status;
        throw err;
      }
      const data = (await resp.json()) as { message?: { content?: string } };
      const text = data.message?.content ?? '';
      if (req.onToken && text) req.onToken(text);
      return { text, citations: [], modelUsed: req.modelId, provider: 'ollama' };
    }

    if (modelMeta.provider === 'general') {
      const apiKey = process.env.GENERAL_API_KEY!;
      const resp = await fetch(modelMeta.apiEndpoint, {
        method: 'POST',
        signal: tc.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: process.env.GENERAL_API_MODEL || req.modelId,
          messages: [
            { role: 'system', content: req.systemInstruction },
            ...(req.history || []).slice(-10).map((m) => ({ role: m.role, content: m.content })),
            { role: 'user', content: req.prompt },
          ],
        }),
      });
      if (!resp.ok) {
        const err = new Error(`General API adapter error (${resp.status}): ${await resp.text()}`) as Error & {
          status?: number;
          headers?: Record<string, string>;
        };
        err.status = resp.status;
        err.headers = { 'retry-after': resp.headers.get('retry-after') || '' };
        throw err;
      }
      const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = data.choices?.[0]?.message?.content ?? '';
      if (req.onToken && text) req.onToken(text);
      return { text, citations: [], modelUsed: req.modelId, provider: 'general' };
    }
  } finally {
    tc.cleanup();
  }

  throw new Error(`Unsupported provider: ${modelMeta.provider}`);
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const ai = getGeminiClient();
  const res = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: [text.slice(0, 6000)],
  });
  return res.embeddings?.[0]?.values ?? [];
}

export async function transcribeAudioFile(base64Data: string, mimeType: string): Promise<string> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        {
          text: 'Transcribe this audio accurately. Preserve speaker turns and technical terms if clear.',
        },
      ],
    },
  });
  return response.text ?? '';
}

export async function synthesizeSpeechWav(text: string, voiceName = 'Kore'): Promise<string> {
  const ttsAi = getGeminiTtsClient();
  const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
  const safeVoice = allowedVoices.has(voiceName) ? voiceName : 'Kore';

  const response = await ttsAi.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: text.slice(0, 3500),
            speechMetadata: {
              style: 'Clear, composed enterprise briefing voice',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: safeVoice },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Speech synthesis did not return audio data.');
  }
  return base64Audio;
}

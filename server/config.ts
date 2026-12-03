import 'dotenv/config';
import path from 'path';
import fs from 'fs';

export const PORT = Number(process.env.PORT || 3000);

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');
export const DB_FILE = path.resolve(DATA_DIR, 'infinity-db.json');

export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

export const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/csv',
  'application/json',
  'text/javascript',
  'application/javascript',
  'text/typescript',
  'text/x-python',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/webm',
  'audio/ogg',
  'video/mp4',
  'video/webm',
]);

export function ensureDataDirectories(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
}

export function getProviderAvailability() {
  return {
    gemini: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
    openai: Boolean(process.env.OPENAI_API_KEY),
    anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
    huggingface: Boolean(process.env.HUGGINGFACE_API_KEY),
    ollama: Boolean(process.env.OLLAMA_BASE_URL),
    generalApi: Boolean(process.env.GENERAL_API_URL && process.env.GENERAL_API_KEY),
    qdrant: Boolean(process.env.QDRANT_URL),
  };
}

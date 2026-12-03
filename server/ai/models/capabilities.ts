export type InputModality = 'text' | 'image' | 'pdf' | 'audio' | 'video' | 'code';
export type OutputModality = 'text' | 'json' | 'audio' | 'embeddings';
export type CostTier = 'low' | 'standard' | 'high';

export interface ModalityRequirements {
  inputModalities: InputModality[];
  outputModality: OutputModality;
  requiresSearch?: boolean;
  requiresReasoning?: boolean;
  minContextTokens?: number;
}

export function extractRequiredModalities(params: {
  attachments?: Array<{ mimeType: string }>;
  useSearch?: boolean;
  intent?: string;
}): ModalityRequirements {
  const inputModalities = new Set<InputModality>(['text']);

  for (const att of params.attachments || []) {
    const mime = (att.mimeType || '').toLowerCase();
    if (mime.startsWith('image/')) inputModalities.add('image');
    else if (mime === 'application/pdf') inputModalities.add('pdf');
    else if (mime.startsWith('audio/')) inputModalities.add('audio');
    else if (mime.startsWith('video/')) inputModalities.add('video');
    else if (mime.includes('javascript') || mime.includes('typescript') || mime.includes('python')) {
      inputModalities.add('code');
    }
  }

  if (params.intent === 'coding') {
    inputModalities.add('code');
  }

  return {
    inputModalities: Array.from(inputModalities),
    outputModality: 'text',
    requiresSearch: params.useSearch,
    requiresReasoning: params.intent === 'research' || params.intent === 'coding' || params.intent === 'data_analysis',
  };
}

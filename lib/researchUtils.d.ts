export type QueryValidationResult =
  | { ok: true; query: string }
  | { ok: false; error: string };

export function validateResearchQuery(
  rawQuery: unknown,
  maxLength?: number
): QueryValidationResult;

export function sanitizeCitationUrl(rawUrl: unknown): string | null;

export function extractJsonFromLlmOutput(rawText: unknown): any;

export function deduplicateSources<T extends { url?: unknown }>(
  results: T[]
): Array<T & { url: string }>;

export interface SseBufferResult {
  deltas: string[];
  done: boolean;
  remainder: string;
}

export function consumeSseBuffer(
  buffer: string,
  chunkText: string
): SseBufferResult;

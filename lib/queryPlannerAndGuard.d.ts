export type QueryIntent =
  | "empty"
  | "comparison"
  | "how_to"
  | "troubleshooting"
  | "exploratory"
  | "factual";

export interface QueryPlan {
  originalQuery: string;
  intent: QueryIntent;
  subQuestions: string[];
}

export interface SanitizedSnippet {
  cleanText: string;
  injectionDetected: boolean;
  matchedSignals: string[];
}

export interface RankedSource {
  url: string;
  domain: string;
  title: string;
  content: string;
  score: number;
  occurrences: number;
  injectionDetected: boolean;
  matchedSignals: string[];
}

export interface ContextBudgetResult {
  contextBlocks: string[];
  usedChars: number;
  includedCount: number;
  droppedCount: number;
}

export function decomposeResearchQuery(
  rawQuery: unknown,
  options?: { maxSubQuestions?: number }
): QueryPlan;

export function sanitizeUntrustedSnippet(
  rawText: unknown,
  options?: { maxChars?: number }
): SanitizedSnippet;

export function deduplicateAndRankSources(
  rawSources: Array<{
    url?: unknown;
    title?: unknown;
    content?: unknown;
    score?: unknown;
  }>,
  options?: {
    maxSources?: number;
    maxPerDomain?: number;
    maxSnippetChars?: number;
  }
): RankedSource[];

export function allocateContextBudget(
  sources: Array<{ url: string; title: string; content: string }>,
  options?: { maxTotalChars?: number }
): ContextBudgetResult;

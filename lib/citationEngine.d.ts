export type SourceTier =
  | "government"
  | "academic"
  | "documentation"
  | "web"
  | "invalid";

export interface CitationMatch {
  raw: string;
  indices: number[];
  start: number;
  end: number;
}

export type AnswerToken =
  | { type: "text"; text: string }
  | {
      type: "citation";
      index: number;
      url: string;
      title: string;
      domain: string;
      tier: SourceTier;
    };

export interface CitationAuditReport {
  totalSources: number;
  citedIndices: number[];
  uncitedIndices: number[];
  invalidIndices: number[];
  hasHallucinatedCitations: boolean;
  uniqueDomains: number;
  domainDiversityRatio: number;
  sourceUtilizationRatio: number;
  tierCounts: Record<SourceTier, number>;
}

export function canonicalizeSourceUrl(rawUrl: unknown): string | null;
export function extractNormalizedDomain(rawUrl: unknown): string | null;
export function classifySourceTier(rawUrl: unknown): SourceTier;
export function parseCitationMatches(text: unknown): CitationMatch[];
export function tokenizeAnswerCitations(
  text: unknown,
  sources?: Array<{ url?: unknown; title?: unknown }>
): AnswerToken[];
export function auditCitationGrounding(
  answer: unknown,
  sources?: Array<{ url?: unknown; title?: unknown }>
): CitationAuditReport;

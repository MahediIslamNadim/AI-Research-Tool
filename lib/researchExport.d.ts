export interface ExportableResearchRecord {
  query: string;
  answer: string;
  sources?: Array<{ url?: string; title?: string }>;
  subQuestions?: string[];
  hasContradictions?: boolean;
  verificationNotes?: string[];
  exportedAt?: string;
}

export function formatResearchMarkdown(record: ExportableResearchRecord): string;
export function formatResearchJson(record: ExportableResearchRecord): string;

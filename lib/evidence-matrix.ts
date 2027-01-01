/**
 * Evidence Matrix & Claim Verification Scorer for AI-Research-Tool.
 *
 * Maps extracted factual claims against retrieved sources, measures
 * domain diversity, checks recency freshness, flags unsupported or
 * single-source claims, and exports a clean Markdown evidence table.
 */

export interface EvidenceSource {
  id: string;
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
}

export interface ClaimEvaluation {
  claim: string;
  supportingSourceIds: string[];
  uniqueDomains: string[];
  coverageRatio: number;
  confidence: "high" | "medium" | "low" | "unsupported";
}

export interface EvidenceMatrixReport {
  totalClaims: number;
  supportedClaims: number;
  unsupportedClaims: number;
  totalSources: number;
  uniqueSourceDomains: number;
  domainDiversityScore: number;
  freshnessScore: number;
  overallScore: number;
  evaluations: ClaimEvaluation[];
}

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "with", "this", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "you", "your", "can", "will", "into",
  "about", "more", "than", "then", "also", "been", "being", "their", "there",
  "which", "when", "where", "what", "while", "over", "under", "such", "only",
]);

export function extractDomain(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "unknown";
  }
}

export function tokenizeSignificantTerms(text: string): string[] {
  const words = (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return Array.from(new Set(words));
}

function computeFreshnessScore(sources: EvidenceSource[], nowMs: number): number {
  const dated = sources
    .map((s) => (s.publishedAt ? Date.parse(s.publishedAt) : NaN))
    .filter((t) => Number.isFinite(t));

  if (dated.length === 0) return 0.5;
  const dayMs = 86_400_000;
  let total = 0;
  for (const ts of dated) {
    const ageDays = Math.max(0, (nowMs - ts) / dayMs);
    if (ageDays <= 30) total += 1.0;
    else if (ageDays <= 180) total += 0.8;
    else if (ageDays <= 365) total += 0.6;
    else if (ageDays <= 730) total += 0.4;
    else total += 0.2;
  }
  return Number((total / dated.length).toFixed(3));
}

export function evaluateClaimSupport(
  claim: string,
  sources: EvidenceSource[],
  minTermOverlap = 0.45
): ClaimEvaluation {
  const claimTerms = tokenizeSignificantTerms(claim);
  if (claimTerms.length === 0) {
    return {
      claim,
      supportingSourceIds: [],
      uniqueDomains: [],
      coverageRatio: 0,
      confidence: "unsupported",
    };
  }

  const supportingIds: string[] = [];
  const domains = new Set<string>();
  let bestRatio = 0;

  for (const src of sources) {
    const srcText = `${src.title} ${src.snippet}`.toLowerCase();
    const matched = claimTerms.filter((term) => srcText.includes(term)).length;
    const ratio = matched / claimTerms.length;
    if (ratio > bestRatio) bestRatio = ratio;
    if (ratio >= minTermOverlap) {
      supportingIds.push(src.id);
      domains.add(extractDomain(src.url));
    }
  }

  const uniqueDomains = Array.from(domains).sort();
  let confidence: ClaimEvaluation["confidence"] = "unsupported";
  if (uniqueDomains.length >= 2) confidence = "high";
  else if (supportingIds.length >= 1 && bestRatio >= 0.7) confidence = "medium";
  else if (supportingIds.length >= 1) confidence = "low";

  return {
    claim,
    supportingSourceIds: supportingIds,
    uniqueDomains,
    coverageRatio: Number(bestRatio.toFixed(3)),
    confidence,
  };
}

export function buildEvidenceMatrix(
  claims: string[],
  sources: EvidenceSource[],
  nowMs: number = Date.now()
): EvidenceMatrixReport {
  const cleanClaims = claims.map((c) => c.trim()).filter(Boolean);
  const evaluations = cleanClaims.map((claim) => evaluateClaimSupport(claim, sources));

  const supportedClaims = evaluations.filter((e) => e.confidence !== "unsupported").length;
  const unsupportedClaims = evaluations.length - supportedClaims;
  const allDomains = new Set(sources.map((s) => extractDomain(s.url)).filter((d) => d !== "unknown"));

  const domainDiversityScore =
    sources.length === 0 ? 0 : Number((allDomains.size / sources.length).toFixed(3));
  const freshnessScore = computeFreshnessScore(sources, nowMs);
  const supportRatio = evaluations.length === 0 ? 0 : supportedClaims / evaluations.length;

  const overallScore = Number(
    (supportRatio * 0.6 + domainDiversityScore * 0.25 + freshnessScore * 0.15).toFixed(3)
  );

  return {
    totalClaims: evaluations.length,
    supportedClaims,
    unsupportedClaims,
    totalSources: sources.length,
    uniqueSourceDomains: allDomains.size,
    domainDiversityScore,
    freshnessScore,
    overallScore,
    evaluations,
  };
}

export function formatEvidenceMatrixMarkdown(report: EvidenceMatrixReport): string {
  const lines = [
    "# Evidence Matrix Report",
    "",
    `- **Claims supported:** ${report.supportedClaims} / ${report.totalClaims}`,
    `- **Unique domains:** ${report.uniqueSourceDomains} / ${report.totalSources} (diversity: ${report.domainDiversityScore})`,
    `- **Freshness score:** ${report.freshnessScore}`,
    `- **Overall confidence score:** ${report.overallScore}`,
    "",
    "| Claim | Sources | Domains | Confidence |",
    "| :--- | :--- | :--- | :--- |",
  ];

  for (const row of report.evaluations) {
    const safeClaim = row.claim.replace(/\|/g, "\\|");
    const srcList = row.supportingSourceIds.length ? row.supportingSourceIds.join(", ") : "None";
    const domList = row.uniqueDomains.length ? row.uniqueDomains.join(", ") : "-";
    lines.push(`| ${safeClaim} | ${srcList} | ${domList} | ${row.confidence} |`);
  }

  return lines.join("\n") + "\n";
}

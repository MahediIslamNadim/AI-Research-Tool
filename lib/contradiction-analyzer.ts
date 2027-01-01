import type { Source } from "./types";

export interface NumericClaim {
  kind: "percent" | "currency_usd" | "year";
  value: number;
  raw: string;
  domain: string;
  url: string;
}

export interface ClaimConflict {
  kind: "percent" | "currency_usd";
  minValue: number;
  maxValue: number;
  spreadRatio: number;
  domains: string[];
  summary: string;
}

export interface VerificationSummary {
  has_contradictions: boolean;
  verification_notes: string[];
  conflicts: ClaimConflict[];
  newestYearMentioned: number | null;
  oldestYearMentioned: number | null;
}

const PERCENT_RE = /\b(\d+(?:\.\d+)?)\s*%/g;
const USD_RE = /\$(\d+(?:,\d{3})*(?:\.\d+)?)\s*(billion|million|thousand|B|M|K)?\b/gi;
const YEAR_RE = /\b(19[89]\d|20[0-3]\d)\b/g;

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "unknown";
  }
}

function normalizeMagnitude(num: number, unit?: string): number {
  if (!unit) return num;
  const u = unit.toLowerCase();
  if (u === "billion" || u === "b") return num * 1e9;
  if (u === "million" || u === "m") return num * 1e6;
  if (u === "thousand" || u === "k") return num * 1e3;
  return num;
}

/**
 * Extracts structured quantitative claims (percentages, USD figures, years)
 * from a list of research sources.
 */
export function extractNumericClaims(sources: Source[]): NumericClaim[] {
  const claims: NumericClaim[] = [];

  for (const src of sources) {
    const text = `${src.title || ""} ${src.content || ""}`;
    const domain = extractDomain(src.url);

    let match: RegExpExecArray | null;
    PERCENT_RE.lastIndex = 0;
    while ((match = PERCENT_RE.exec(text)) !== null) {
      const value = Number(match[1]);
      if (Number.isFinite(value) && value >= 0 && value <= 1000) {
        claims.push({ kind: "percent", value, raw: match[0], domain, url: src.url });
      }
    }

    USD_RE.lastIndex = 0;
    while ((match = USD_RE.exec(text)) !== null) {
      const base = Number(match[1].replace(/,/g, ""));
      if (Number.isFinite(base) && base > 0) {
        claims.push({
          kind: "currency_usd",
          value: normalizeMagnitude(base, match[2]),
          raw: match[0],
          domain,
          url: src.url,
        });
      }
    }

    YEAR_RE.lastIndex = 0;
    while ((match = YEAR_RE.exec(text)) !== null) {
      const yr = Number(match[1]);
      if (Number.isFinite(yr)) {
        claims.push({ kind: "year", value: yr, raw: match[0], domain, url: src.url });
      }
    }
  }

  return claims;
}

/**
 * Deterministic cross-source verification pass that flags large quantitative
 * divergences across distinct domains and summarizes temporal freshness.
 * Directly aligns with `ResearchResponse.has_contradictions` and `verification_notes`.
 */
export function analyzeSourceContradictions(
  sources: Source[],
  divergenceThreshold = 0.25
): VerificationSummary {
  const claims = extractNumericClaims(sources);
  const conflicts: ClaimConflict[] = [];
  const notes: string[] = [];

  for (const kind of ["percent", "currency_usd"] as const) {
    const subset = claims.filter((c) => c.kind === kind);
    const domains = Array.from(new Set(subset.map((c) => c.domain)));
    if (domains.length < 2) continue;

    // Use one representative median value per domain to avoid intra-article noise
    const perDomainValues: number[] = domains.map((d) => {
      const vals = subset
        .filter((c) => c.domain === d)
        .map((c) => c.value)
        .sort((a, b) => a - b);
      return vals[Math.floor(vals.length / 2)];
    });

    const minVal = Math.min(...perDomainValues);
    const maxVal = Math.max(...perDomainValues);
    const baseline = Math.max(Math.abs(minVal), 1e-6);
    const spreadRatio = Number(((maxVal - minVal) / baseline).toFixed(3));

    if (spreadRatio >= divergenceThreshold) {
      const label = kind === "percent" ? "percentage" : "USD figure";
      const summary = `Divergent ${label} claims across ${domains.length} domains (${minVal} vs ${maxVal}; spread ${Math.round(spreadRatio * 100)}%)`;
      conflicts.push({
        kind,
        minValue: minVal,
        maxValue: maxVal,
        spreadRatio,
        domains,
        summary,
      });
      notes.push(summary);
    }
  }

  const years = claims.filter((c) => c.kind === "year").map((c) => c.value);
  const newestYearMentioned = years.length > 0 ? Math.max(...years) : null;
  const oldestYearMentioned = years.length > 0 ? Math.min(...years) : null;

  if (newestYearMentioned !== null && oldestYearMentioned !== null && newestYearMentioned - oldestYearMentioned >= 3) {
    notes.push(
      `Sources span multiple years (${oldestYearMentioned}–${newestYearMentioned}); verify that figures reflect the latest period.`
    );
  }

  return {
    has_contradictions: conflicts.length > 0,
    verification_notes: notes,
    conflicts,
    newestYearMentioned,
    oldestYearMentioned,
  };
}

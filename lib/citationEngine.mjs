/**
 * Inline citation parser, source URL canonicalizer, domain diversity analyzer,
 * and citation-grounding auditor for AI Research Tool answers.
 * Zero external dependencies — safe for both Node.js API routes and browser UI.
 */

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "ref",
  "ref_src",
]);

const ACADEMIC_DOMAINS = new Set([
  "arxiv.org",
  "pubmed.ncbi.nlm.nih.gov",
  "ncbi.nlm.nih.gov",
  "scholar.google.com",
  "nature.com",
  "science.org",
  "sciencedirect.com",
  "ieee.org",
  "ieeexplore.ieee.org",
  "acm.org",
  "dl.acm.org",
  "springer.com",
  "link.springer.com",
  "wiley.com",
  "jstor.org",
  "biorxiv.org",
  "medrxiv.org",
]);

const DOCS_DOMAINS = new Set([
  "developer.mozilla.org",
  "docs.github.com",
  "github.com",
  "docs.python.org",
  "nodejs.org",
  "nextjs.org",
  "react.dev",
  "typescriptlang.org",
  "kubernetes.io",
  "datatracker.ietf.org",
  "w3.org",
  "rfc-editor.org",
]);

/**
 * Validate and canonicalize an HTTP/HTTPS URL, stripping common tracking query parameters.
 * Rejects non-http(s) protocols such as javascript:, data:, or file:.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function canonicalizeSourceUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  // Strip tracking parameters deterministically
  const keysToDelete = [];
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }

  parsed.hash = "";
  return parsed.toString();
}

/**
 * Extract normalized hostname (without leading "www.") from a safe URL.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function extractNormalizedDomain(rawUrl) {
  const safe = canonicalizeSourceUrl(rawUrl);
  if (!safe) return null;
  const host = new URL(safe).hostname.toLowerCase();
  return host.startsWith("www.") ? host.slice(4) : host;
}

/**
 * Classify a source domain into a rough authority tier for UI badges / diversity auditing.
 * @param {unknown} rawUrl
 * @returns {"government" | "academic" | "documentation" | "web" | "invalid"}
 */
export function classifySourceTier(rawUrl) {
  const domain = extractNormalizedDomain(rawUrl);
  if (!domain) return "invalid";

  if (
    domain.endsWith(".gov") ||
    domain.endsWith(".gov.uk") ||
    domain.endsWith(".gov.bd") ||
    domain.endsWith(".mil") ||
    domain.endsWith(".int")
  ) {
    return "government";
  }

  if (
    domain.endsWith(".edu") ||
    domain.endsWith(".ac.uk") ||
    domain.endsWith(".ac.bd") ||
    ACADEMIC_DOMAINS.has(domain)
  ) {
    return "academic";
  }

  if (
    DOCS_DOMAINS.has(domain) ||
    domain.startsWith("docs.") ||
    domain.startsWith("developer.")
  ) {
    return "documentation";
  }

  return "web";
}

/**
 * Parse inline citation bracket groups like "[1]", "[1, 2]", "[1-3]" into 1-based indices.
 * Ignores Markdown links like "[title](https://...)".
 * @param {unknown} text
 * @returns {Array<{ raw: string, indices: number[], start: number, end: number }>}
 */
export function parseCitationMatches(text) {
  if (typeof text !== "string" || !text) return [];
  const matches = [];
  // Match [1], [1, 2], [1-3], [1, 3-5] not immediately followed by "(" (Markdown link)
  const regex = /\[(\d+(?:\s*[-–]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-–]\s*\d+)?)*)\](?!\()/g;

  let m;
  while ((m = regex.exec(text)) !== null) {
    const body = m[1];
    const indices = [];
    const parts = body.split(",");
    let validGroup = true;

    for (const part of parts) {
      const range = part.trim().split(/\s*[-–]\s*/);
      if (range.length === 1) {
        const num = Number.parseInt(range[0], 10);
        if (!Number.isInteger(num) || num <= 0 || num > 500) {
          validGroup = false;
          break;
        }
        indices.push(num);
      } else if (range.length === 2) {
        const a = Number.parseInt(range[0], 10);
        const b = Number.parseInt(range[1], 10);
        if (
          !Number.isInteger(a) ||
          !Number.isInteger(b) ||
          a <= 0 ||
          b < a ||
          b - a > 25 ||
          b > 500
        ) {
          validGroup = false;
          break;
        }
        for (let k = a; k <= b; k++) {
          indices.push(k);
        }
      } else {
        validGroup = false;
        break;
      }
    }

    if (validGroup && indices.length > 0) {
      matches.push({
        raw: m[0],
        indices,
        start: m.index,
        end: m.index + m[0].length,
      });
    }
  }

  return matches;
}

/**
 * Tokenize answer text into safe renderable segments ("text" or "citation").
 * Out-of-range or unsafe-URL citations are safely downgraded to plain text.
 * @param {unknown} text
 * @param {Array<{ url?: unknown, title?: unknown }>} sources
 * @returns {Array<
 *   | { type: "text", text: string }
 *   | { type: "citation", index: number, url: string, title: string, domain: string, tier: string }
 * >}
 */
export function tokenizeAnswerCitations(text, sources = []) {
  if (typeof text !== "string" || !text) return [];
  const safeSources = Array.isArray(sources) ? sources : [];
  const matches = parseCitationMatches(text);
  if (matches.length === 0) {
    return [{ type: "text", text }];
  }

  const tokens = [];
  let cursor = 0;

  const pushText = (chunk) => {
    if (!chunk) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === "text") {
      prev.text += chunk;
    } else {
      tokens.push({ type: "text", text: chunk });
    }
  };

  for (const match of matches) {
    if (match.start > cursor) {
      pushText(text.slice(cursor, match.start));
    }

    const resolved = [];
    for (const idx of match.indices) {
      const src = safeSources[idx - 1];
      const url = canonicalizeSourceUrl(src?.url);
      if (url) {
        const domain = extractNormalizedDomain(url) || "";
        resolved.push({
          type: "citation",
          index: idx,
          url,
          title: typeof src?.title === "string" && src.title.trim() ? src.title.trim() : domain,
          domain,
          tier: classifySourceTier(url),
        });
      }
    }

    if (resolved.length === match.indices.length) {
      for (const tok of resolved) {
        tokens.push(tok);
      }
    } else {
      // At least one index in this group is invalid/unsafe -> keep literal text
      pushText(match.raw);
    }

    cursor = match.end;
  }

  if (cursor < text.length) {
    pushText(text.slice(cursor));
  }

  return tokens;
}

/**
 * Audit an answer's inline citations against its source list.
 * Detects hallucinated out-of-range citation indices, unused sources, and domain diversity.
 * @param {unknown} answer
 * @param {Array<{ url?: unknown, title?: unknown }>} sources
 */
export function auditCitationGrounding(answer, sources = []) {
  const safeSources = Array.isArray(sources) ? sources : [];
  const totalSources = safeSources.length;
  const matches = parseCitationMatches(answer);

  const citedValid = new Set();
  const invalidIndices = new Set();

  for (const m of matches) {
    for (const idx of m.indices) {
      if (idx >= 1 && idx <= totalSources && canonicalizeSourceUrl(safeSources[idx - 1]?.url)) {
        citedValid.add(idx);
      } else {
        invalidIndices.add(idx);
      }
    }
  }

  const uncitedIndices = [];
  const domains = new Set();
  const tierCounts = {
    government: 0,
    academic: 0,
    documentation: 0,
    web: 0,
    invalid: 0,
  };

  for (let i = 0; i < totalSources; i++) {
    const idx = i + 1;
    if (!citedValid.has(idx)) {
      uncitedIndices.push(idx);
    }
    const domain = extractNormalizedDomain(safeSources[i]?.url);
    if (domain) domains.add(domain);
    const tier = classifySourceTier(safeSources[i]?.url);
    tierCounts[tier] += 1;
  }

  const uniqueDomains = domains.size;
  const validSourceCount = totalSources - tierCounts.invalid;
  const domainDiversityRatio =
    validSourceCount > 0 ? Number((uniqueDomains / validSourceCount).toFixed(3)) : 0;
  const sourceUtilizationRatio =
    totalSources > 0 ? Number((citedValid.size / totalSources).toFixed(3)) : 0;

  return {
    totalSources,
    citedIndices: Array.from(citedValid).sort((a, b) => a - b),
    uncitedIndices,
    invalidIndices: Array.from(invalidIndices).sort((a, b) => a - b),
    hasHallucinatedCitations: invalidIndices.size > 0,
    uniqueDomains,
    domainDiversityRatio,
    sourceUtilizationRatio,
    tierCounts,
  };
}

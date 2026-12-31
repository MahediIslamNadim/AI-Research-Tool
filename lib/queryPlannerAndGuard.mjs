/**
 * Multi-step query planner, cross-query source deduplicator/ranker,
 * indirect prompt-injection sanitizer, and synthesis context-budget packer
 * for AI Research Tool. Zero external dependencies.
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

const INJECTION_PATTERNS = [
  {
    name: "ignore_previous",
    regex: /\bignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules|directions)\b/gi,
  },
  {
    name: "system_override",
    regex: /\b(?:you\s+are\s+now|act\s+as\s+(?:a\s+)?system|override\s+system\s+prompt|reveal\s+(?:your\s+)?system\s+prompt)\b/gi,
  },
  {
    name: "control_tokens",
    regex: /<\|(?:im_start|im_end|system|endoftext)\|>/gi,
  },
  {
    name: "role_delimiter",
    regex: /(?:^|\n)\s*(?:###\s*)?(?:SYSTEM|DEVELOPER|ASSISTANT)\s*:\s*/gi,
  },
];

const ZERO_WIDTH_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

/**
 * Normalize and validate an HTTP(S) URL for deduplication.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
function normalizeUrlKey(rawUrl) {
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
  for (const key of Array.from(parsed.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
      parsed.searchParams.delete(key);
    }
  }
  parsed.hash = "";
  let href = parsed.toString();
  if (parsed.pathname !== "/" && href.endsWith("/")) {
    href = href.slice(0, -1);
  }
  return href;
}

function getDomain(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return host.startsWith("www.") ? host.slice(4) : host;
  } catch {
    return "";
  }
}

/**
 * Classify query intent and decompose complex queries into bounded sub-questions.
 * @param {unknown} rawQuery
 * @param {{ maxSubQuestions?: number }} [options]
 */
export function decomposeResearchQuery(rawQuery, options = {}) {
  const maxSubQuestions = Math.max(1, Math.min(8, Math.floor(options.maxSubQuestions ?? 4)));
  const cleaned = String(rawQuery ?? "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return {
      originalQuery: "",
      intent: "empty",
      subQuestions: [],
    };
  }

  const lower = cleaned.toLowerCase();
  let intent = "factual";
  if (/\b(?:vs\.?|versus|compare|comparison|difference\s+between)\b/i.test(lower)) {
    intent = "comparison";
  } else if (/\b(?:how\s+to|step[\s-]by[\s-]step|guide|tutorial|setup|install)\b/i.test(lower)) {
    intent = "how_to";
  } else if (/\b(?:error|fix|debug|troubleshoot|crash|not\s+working|failed)\b/i.test(lower)) {
    intent = "troubleshooting";
  } else if (cleaned.split(" ").length >= 10 || /\b(?:and|also|plus|trade-?offs?)\b/i.test(lower)) {
    intent = "exploratory";
  }

  const candidates = [];
  const pushUnique = (q) => {
    const norm = q.replace(/\s+/g, " ").trim().replace(/[?,;]+$/, "");
    if (!norm || norm.length < 3) return;
    const key = norm.toLowerCase();
    if (!candidates.some((existing) => existing.toLowerCase() === key)) {
      candidates.push(norm);
    }
  };

  // Handle explicit "Compare A vs B" patterns
  const vsMatch = cleaned.match(
    /^(?:compare\s+)?(.+?)\s+(?:vs\.?|versus)\s+(.+?)(?:\s+for\s+(.+))?$/i
  );
  if (vsMatch) {
    const left = vsMatch[1].trim();
    const right = vsMatch[2].trim();
    const context = vsMatch[3]?.trim();
    pushUnique(cleaned);
    pushUnique(context ? `${left} specs strengths limitations for ${context}` : `${left} key features and limitations`);
    pushUnique(context ? `${right} specs strengths limitations for ${context}` : `${right} key features and limitations`);
    if (context) {
      pushUnique(`${left} vs ${right} benchmarks ${context}`);
    }
  } else {
    // Split multi-part questions separated by "?" or " and " when clauses are substantial
    const questionParts = cleaned
      .split(/\?\s+/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 6);

    if (questionParts.length > 1) {
      for (const part of questionParts) {
        pushUnique(part);
      }
    } else {
      pushUnique(cleaned);
      const andParts = cleaned.split(/\s+(?:and|as well as)\s+/i);
      if (andParts.length === 2 && andParts[0].length >= 10 && andParts[1].length >= 10) {
        pushUnique(andParts[0]);
        pushUnique(andParts[1]);
      }
    }
  }

  return {
    originalQuery: cleaned,
    intent,
    subQuestions: candidates.slice(0, maxSubQuestions),
  };
}

/**
 * Sanitize untrusted web snippet text against indirect prompt injection and hidden characters.
 * @param {unknown} rawText
 * @param {{ maxChars?: number }} [options]
 */
export function sanitizeUntrustedSnippet(rawText, options = {}) {
  const maxChars = Math.max(40, Math.floor(options.maxChars ?? 1200));
  let text = String(rawText ?? "");
  const matchedSignals = [];

  if (ZERO_WIDTH_REGEX.test(text)) {
    matchedSignals.push("zero_width_chars");
    text = text.replace(ZERO_WIDTH_REGEX, "");
  }

  for (const { name, regex } of INJECTION_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(text)) {
      matchedSignals.push(name);
      regex.lastIndex = 0;
      text = text.replace(regex, "[redacted-instruction]");
    }
  }

  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxChars) {
    const slice = text.slice(0, maxChars);
    const lastSpace = slice.lastIndexOf(" ");
    text = `${(lastSpace > maxChars * 0.7 ? slice.slice(0, lastSpace) : slice).trimEnd()}…`;
  }

  return {
    cleanText: text,
    injectionDetected: matchedSignals.length > 0,
    matchedSignals,
  };
}

/**
 * Deduplicate web search results across sub-queries, enforce per-domain diversity,
 * sanitize snippets, and rank by combined score.
 * @param {Array<{ url?: unknown, title?: unknown, content?: unknown, score?: unknown }>} rawSources
 * @param {{ maxSources?: number, maxPerDomain?: number, maxSnippetChars?: number }} [options]
 */
export function deduplicateAndRankSources(rawSources, options = {}) {
  const maxSources = Math.max(1, Math.floor(options.maxSources ?? 8));
  const maxPerDomain = Math.max(1, Math.floor(options.maxPerDomain ?? 2));
  const maxSnippetChars = Math.max(80, Math.floor(options.maxSnippetChars ?? 800));

  if (!Array.isArray(rawSources) || rawSources.length === 0) {
    return [];
  }

  const byUrl = new Map();

  for (const item of rawSources) {
    const url = normalizeUrlKey(item?.url);
    if (!url) continue;
    const domain = getDomain(url);
    const title = String(item?.title ?? "").replace(/\s+/g, " ").trim() || domain;
    const rawScore = Number(item?.score);
    const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(1, rawScore)) : 0.5;
    const sanitized = sanitizeUntrustedSnippet(item?.content ?? "", {
      maxChars: maxSnippetChars,
    });

    const existing = byUrl.get(url);
    if (!existing) {
      byUrl.set(url, {
        url,
        domain,
        title,
        content: sanitized.cleanText,
        score,
        occurrences: 1,
        injectionDetected: sanitized.injectionDetected,
        matchedSignals: [...sanitized.matchedSignals],
      });
    } else {
      existing.occurrences += 1;
      existing.score = Math.max(existing.score, score);
      if (sanitized.cleanText.length > existing.content.length) {
        existing.content = sanitized.cleanText;
      }
      if (sanitized.injectionDetected) {
        existing.injectionDetected = true;
        for (const sig of sanitized.matchedSignals) {
          if (!existing.matchedSignals.includes(sig)) {
            existing.matchedSignals.push(sig);
          }
        }
      }
    }
  }

  const ranked = Array.from(byUrl.values()).sort((a, b) => {
    const rankScore = (s) => {
      const freqBoost = Math.min(0.25, (s.occurrences - 1) * 0.1);
      const richBoost = s.content.length >= 120 ? 0.05 : 0;
      const penalty = s.injectionDetected ? -0.35 : 0;
      return s.score + freqBoost + richBoost + penalty;
    };
    return rankScore(b) - rankScore(a);
  });

  const domainCounts = new Map();
  const selected = [];
  for (const src of ranked) {
    const count = domainCounts.get(src.domain) ?? 0;
    if (count >= maxPerDomain) continue;
    domainCounts.set(src.domain, count + 1);
    selected.push(src);
    if (selected.length >= maxSources) break;
  }

  return selected;
}

/**
 * Pack ranked sources into a strict synthesis character budget for the LLM prompt.
 * @param {Array<{ url: string, title: string, content: string }>} sources
 * @param {{ maxTotalChars?: number }} [options]
 */
export function allocateContextBudget(sources, options = {}) {
  const maxTotalChars = Math.max(200, Math.floor(options.maxTotalChars ?? 6000));
  if (!Array.isArray(sources) || sources.length === 0) {
    return { contextBlocks: [], usedChars: 0, includedCount: 0, droppedCount: 0 };
  }

  const contextBlocks = [];
  let usedChars = 0;

  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    const header = `[${i + 1}] ${src.title} (${src.url})\n`;
    const remaining = maxTotalChars - usedChars;
    if (remaining <= header.length + 20) {
      break;
    }
    const maxBody = remaining - header.length;
    const body =
      src.content.length > maxBody
        ? `${src.content.slice(0, Math.max(1, maxBody - 1)).trimEnd()}…`
        : src.content;
    const block = `${header}${body}`;
    contextBlocks.push(block);
    usedChars += block.length;
  }

  return {
    contextBlocks,
    usedChars,
    includedCount: contextBlocks.length,
    droppedCount: sources.length - contextBlocks.length,
  };
}

/**
 * Safe Markdown and JSON exporters for completed AI Research Tool briefings.
 */

function sanitizeHttpUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function escapeMarkdownLabel(text) {
  return String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/([\\[\]()])/g, "\\$1")
    .trim();
}

/**
 * Format a research result as a clean, shareable Markdown briefing with sanitized citation URLs.
 * @param {{
 *   query: string,
 *   answer: string,
 *   sources?: Array<{ url?: string, title?: string }>,
 *   subQuestions?: string[],
 *   hasContradictions?: boolean,
 *   verificationNotes?: string[],
 *   exportedAt?: string
 * }} record
 * @returns {string}
 */
export function formatResearchMarkdown(record) {
  const query = String(record?.query ?? "").trim() || "Untitled Research";
  const answer = String(record?.answer ?? "").trim();
  const exportedAt = record?.exportedAt || new Date().toISOString();
  const subQuestions = Array.isArray(record?.subQuestions)
    ? record.subQuestions.filter((q) => typeof q === "string" && q.trim().length > 0)
    : [];
  const verificationNotes = Array.isArray(record?.verificationNotes)
    ? record.verificationNotes.filter((n) => typeof n === "string" && n.trim().length > 0)
    : [];
  const rawSources = Array.isArray(record?.sources) ? record.sources : [];

  const lines = [
    `# ${query.replace(/[\r\n]+/g, " ")}`,
    "",
    `_Exported: ${exportedAt}_`,
    "",
  ];

  if (subQuestions.length > 0) {
    lines.push("## Sub-Questions Explored", "");
    for (const sq of subQuestions) {
      lines.push(`- ${sq.trim()}`);
    }
    lines.push("");
  }

  lines.push("## Answer", "", answer || "_No answer content._", "");

  if (typeof record?.hasContradictions === "boolean") {
    const status = record.hasContradictions
      ? "Contradictions detected across sources"
      : "Verified — no contradictions detected";
    lines.push("## Verification", "", `- **Status:** ${status}`);
    for (const note of verificationNotes) {
      lines.push(`- ${note.trim()}`);
    }
    lines.push("");
  }

  const validSources = [];
  for (const src of rawSources) {
    const safeUrl = sanitizeHttpUrl(src?.url);
    if (!safeUrl) continue;
    const label = escapeMarkdownLabel(src?.title || new URL(safeUrl).hostname);
    validSources.push({ label, url: safeUrl });
  }

  if (validSources.length > 0) {
    lines.push("## Sources", "");
    validSources.forEach((src, idx) => {
      lines.push(`${idx + 1}. [${src.label}](${src.url})`);
    });
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Format a research result as a sanitized JSON document string.
 * @param {object} record
 * @returns {string}
 */
export function formatResearchJson(record) {
  const safeSources = (Array.isArray(record?.sources) ? record.sources : [])
    .map((src) => {
      const safeUrl = sanitizeHttpUrl(src?.url);
      if (!safeUrl) return null;
      return {
        title: String(src?.title ?? "").trim(),
        url: safeUrl,
      };
    })
    .filter(Boolean);

  return JSON.stringify(
    {
      query: String(record?.query ?? "").trim(),
      exportedAt: record?.exportedAt || new Date().toISOString(),
      answer: String(record?.answer ?? "").trim(),
      subQuestions: Array.isArray(record?.subQuestions) ? record.subQuestions : [],
      hasContradictions: Boolean(record?.hasContradictions),
      verificationNotes: Array.isArray(record?.verificationNotes) ? record.verificationNotes : [],
      sources: safeSources,
    },
    null,
    2
  );
}

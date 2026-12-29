const MAX_QUERY_LENGTH_DEFAULT = 2000;

/**
 * Validates and trims a user research query.
 * @param {unknown} rawQuery
 * @param {number} [maxLength=2000]
 * @returns {{ ok: true, query: string } | { ok: false, error: string }}
 */
export function validateResearchQuery(rawQuery, maxLength = MAX_QUERY_LENGTH_DEFAULT) {
  if (typeof rawQuery !== "string") {
    return { ok: false, error: "Query must be a non-empty string" };
  }
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { ok: false, error: "Missing query" };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `Query exceeds maximum length of ${maxLength} characters` };
  }
  return { ok: true, query: trimmed };
}

/**
 * Allows only http: and https: URLs to prevent javascript:/data: injection in citation links.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function sanitizeCitationUrl(rawUrl) {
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

/**
 * Extracts and parses JSON (object or array) from LLM output that may include markdown fences or prose.
 * @param {unknown} rawText
 * @returns {any | null}
 */
export function extractJsonFromLlmOutput(rawText) {
  if (typeof rawText !== "string") return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    // Fallback: locate the first JSON object or array span
    const objStart = candidate.indexOf("{");
    const arrStart = candidate.indexOf("[");
    let start = -1;
    let end = -1;

    if (arrStart !== -1 && (objStart === -1 || arrStart < objStart)) {
      start = arrStart;
      end = candidate.lastIndexOf("]");
    } else if (objStart !== -1) {
      start = objStart;
      end = candidate.lastIndexOf("}");
    }

    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Deduplicates search results by normalized safe http/https URL.
 * @template {{ url?: unknown }} T
 * @param {T[]} results
 * @returns {Array<T & { url: string }>}
 */
export function deduplicateSources(results) {
  if (!Array.isArray(results)) return [];
  const seen = new Set();
  const unique = [];

  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const safeUrl = sanitizeCitationUrl(item.url);
    if (!safeUrl || seen.has(safeUrl)) continue;
    seen.add(safeUrl);
    unique.push({ ...item, url: safeUrl });
  }
  return unique;
}

/**
 * Buffers and parses OpenAI/OpenRouter-style SSE chunks across arbitrary TCP boundaries.
 * @param {string} buffer
 * @param {string} chunkText
 * @returns {{ deltas: string[], done: boolean, remainder: string }}
 */
export function consumeSseBuffer(buffer, chunkText) {
  const combined = (buffer || "") + (chunkText || "");
  const lines = combined.split(/\r?\n/);
  const remainder = lines.pop() ?? "";
  const deltas = [];
  let done = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data) continue;
    if (data === "[DONE]") {
      done = true;
      break;
    }
    try {
      const parsed = JSON.parse(data);
      const delta = parsed?.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta.length > 0) {
        deltas.push(delta);
      }
    } catch {
      // Ignore malformed non-JSON SSE keepalive/comment frames
    }
  }

  return { deltas, done, remainder: done ? "" : remainder };
}

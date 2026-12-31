/**
 * Bounded, corruption-resilient research session persistence helper.
 * Works with browser localStorage/sessionStorage or an in-memory adapter for tests.
 */

import { canonicalizeSourceUrl } from "./citationEngine.mjs";

const SCHEMA_VERSION = 1;
const DEFAULT_STORAGE_KEY = "ai_research_tool_sessions_v1";

/**
 * Derive a clean, bounded session title from the first user query.
 * @param {unknown} query
 * @param {number} [maxLen=72]
 * @returns {string}
 */
export function buildSessionTitle(query, maxLen = 72) {
  const clean = String(query ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "Untitled Research";
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function sanitizeMessage(msg) {
  if (!msg || typeof msg !== "object") return null;
  const role = msg.role === "user" || msg.role === "assistant" ? msg.role : null;
  if (!role) return null;
  const id = typeof msg.id === "string" && msg.id.trim() ? msg.id.trim() : null;
  if (!id) return null;

  const clean = {
    id,
    role,
    content: typeof msg.content === "string" ? msg.content : "",
  };

  if (Array.isArray(msg.sources)) {
    const safeSources = [];
    for (const src of msg.sources) {
      const url = canonicalizeSourceUrl(src?.url);
      if (!url) continue;
      safeSources.push({
        url,
        title: typeof src?.title === "string" ? src.title.trim() : "",
        content: typeof src?.content === "string" ? src.content.slice(0, 400) : "",
      });
    }
    if (safeSources.length > 0) clean.sources = safeSources;
  }

  if (Array.isArray(msg.subQuestions)) {
    clean.subQuestions = msg.subQuestions
      .filter((q) => typeof q === "string" && q.trim().length > 0)
      .map((q) => q.trim());
  }

  if (typeof msg.hasContradictions === "boolean") {
    clean.hasContradictions = msg.hasContradictions;
  }

  if (Array.isArray(msg.verificationNotes)) {
    clean.verificationNotes = msg.verificationNotes
      .filter((n) => typeof n === "string" && n.trim().length > 0)
      .map((n) => n.trim());
  }

  if (
    msg.phase === "searching" ||
    msg.phase === "reading" ||
    msg.phase === "writing" ||
    msg.phase === "verifying" ||
    msg.phase === "done"
  ) {
    clean.phase = msg.phase;
  }

  return clean;
}

/**
 * Create a bounded research session store backed by a Web Storage-like adapter.
 * @param {{ getItem(k: string): string | null, setItem(k: string, v: string): void, removeItem?(k: string): void } | null | undefined} storage
 * @param {{ storageKey?: string, maxSessions?: number, maxMessagesPerSession?: number }} [options]
 */
export function createResearchSessionStore(storage, options = {}) {
  const storageKey = options.storageKey || DEFAULT_STORAGE_KEY;
  const maxSessions = Math.max(1, Math.floor(options.maxSessions ?? 50));
  const maxMessagesPerSession = Math.max(
    2,
    Math.floor(options.maxMessagesPerSession ?? 100)
  );

  function readPayload() {
    if (!storage || typeof storage.getItem !== "function") {
      return { version: SCHEMA_VERSION, sessions: [] };
    }
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return { version: SCHEMA_VERSION, sessions: [] };
      const parsed = JSON.parse(raw);
      if (
        !parsed ||
        parsed.version !== SCHEMA_VERSION ||
        !Array.isArray(parsed.sessions)
      ) {
        return { version: SCHEMA_VERSION, sessions: [] };
      }
      const sessions = parsed.sessions
        .filter((s) => s && typeof s.id === "string" && s.id.trim())
        .map((s) => ({
          id: s.id.trim(),
          title: buildSessionTitle(s.title),
          createdAt: typeof s.createdAt === "string" ? s.createdAt : new Date(0).toISOString(),
          updatedAt: typeof s.updatedAt === "string" ? s.updatedAt : new Date(0).toISOString(),
          messages: Array.isArray(s.messages)
            ? s.messages.map(sanitizeMessage).filter(Boolean).slice(-maxMessagesPerSession)
            : [],
        }))
        .slice(0, maxSessions);
      return { version: SCHEMA_VERSION, sessions };
    } catch {
      return { version: SCHEMA_VERSION, sessions: [] };
    }
  }

  function writePayload(sessions) {
    if (!storage || typeof storage.setItem !== "function") return false;
    const bounded = sessions.slice(0, maxSessions);
    try {
      storage.setItem(
        storageKey,
        JSON.stringify({ version: SCHEMA_VERSION, sessions: bounded })
      );
      return true;
    } catch {
      // Handle QuotaExceededError gracefully by trimming oldest sessions
      let trimmed = bounded.slice();
      while (trimmed.length > 1) {
        trimmed.pop();
        try {
          storage.setItem(
            storageKey,
            JSON.stringify({ version: SCHEMA_VERSION, sessions: trimmed })
          );
          return true;
        } catch {
          // continue trimming
        }
      }
      return false;
    }
  }

  return {
    listSessions() {
      return readPayload().sessions;
    },

    getSession(sessionId) {
      if (typeof sessionId !== "string" || !sessionId.trim()) return null;
      return readPayload().sessions.find((s) => s.id === sessionId) ?? null;
    },

    saveSession(session, nowIso = new Date().toISOString()) {
      if (!session || typeof session.id !== "string" || !session.id.trim()) {
        return null;
      }
      const id = session.id.trim();
      const messages = Array.isArray(session.messages)
        ? session.messages.map(sanitizeMessage).filter(Boolean).slice(-maxMessagesPerSession)
        : [];
      const firstUser = messages.find((m) => m.role === "user");
      const title = buildSessionTitle(session.title || firstUser?.content || "Untitled Research");

      const { sessions } = readPayload();
      const existing = sessions.find((s) => s.id === id);
      const record = {
        id,
        title,
        createdAt: existing?.createdAt || session.createdAt || nowIso,
        updatedAt: nowIso,
        messages,
      };

      const next = [record, ...sessions.filter((s) => s.id !== id)].slice(0, maxSessions);
      writePayload(next);
      return record;
    },

    deleteSession(sessionId) {
      const { sessions } = readPayload();
      const filtered = sessions.filter((s) => s.id !== sessionId);
      if (filtered.length === sessions.length) return false;
      writePayload(filtered);
      return true;
    },

    searchSessions(keyword) {
      const needle = String(keyword ?? "").trim().toLowerCase();
      const { sessions } = readPayload();
      if (!needle) return sessions;
      return sessions.filter((s) => {
        if (s.title.toLowerCase().includes(needle)) return true;
        return s.messages.some((m) => m.content.toLowerCase().includes(needle));
      });
    },

    clearAll() {
      if (!storage) return;
      if (typeof storage.removeItem === "function") {
        storage.removeItem(storageKey);
      } else {
        writePayload([]);
      }
    },
  };
}

import type { Message } from "./types";

export interface ResearchSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface SessionStoreOptions {
  storageKey?: string;
  maxSessions?: number;
  maxMessagesPerSession?: number;
}

export interface ResearchSessionStore {
  listSessions(): ResearchSession[];
  getSession(sessionId: string): ResearchSession | null;
  saveSession(
    session: {
      id: string;
      title?: string;
      createdAt?: string;
      messages: Message[];
    },
    nowIso?: string
  ): ResearchSession | null;
  deleteSession(sessionId: string): boolean;
  searchSessions(keyword: string): ResearchSession[];
  clearAll(): void;
}

export function buildSessionTitle(query: unknown, maxLen?: number): string;
export function createResearchSessionStore(
  storage: StorageAdapter | null | undefined,
  options?: SessionStoreOptions
): ResearchSessionStore;

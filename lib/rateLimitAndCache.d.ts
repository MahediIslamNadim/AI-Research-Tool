export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
  retryAfterSec: number;
}

export interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  maxTrackedKeys?: number;
}

export interface RateLimiter {
  check(key: string, nowMs?: number): RateLimitResult;
  size(): number;
  reset(): void;
}

export interface TtlLruCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
}

export interface TtlLruCache<T = unknown> {
  get(rawKey: string, nowMs?: number): T | undefined;
  set(rawKey: string, value: T, nowMs?: number): boolean;
  stats(): { size: number; hits: number; misses: number };
  clear(): void;
}

export function extractClientIp(
  headers: Headers | Record<string, string | undefined> | null | undefined
): string;

export function createRateLimiter(options?: RateLimiterOptions): RateLimiter;

export function normalizeCacheKey(query: string): string;

export function createTtlLruCache<T = unknown>(
  options?: TtlLruCacheOptions
): TtlLruCache<T>;

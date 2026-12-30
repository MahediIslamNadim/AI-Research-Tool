/**
 * Sliding-window rate limiter and bounded TTL+LRU cache for AI Research Tool API routes.
 * Protects upstream OpenRouter and Tavily quotas with zero external dependencies.
 */

/**
 * Extract a normalized client IP identifier from request headers.
 * @param {Headers | Record<string, string | undefined> | null | undefined} headers
 * @returns {string}
 */
export function extractClientIp(headers) {
  if (!headers) return "unknown";
  const getHeader = (name) => {
    if (typeof headers.get === "function") {
      return headers.get(name) ?? headers.get(name.toLowerCase()) ?? "";
    }
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower && typeof v === "string") {
        return v;
      }
    }
    return "";
  };

  const forwarded = getHeader("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && first.length <= 64) return first;
  }

  const realIp = getHeader("x-real-ip").trim();
  if (realIp && realIp.length <= 64) return realIp;

  return "unknown";
}

/**
 * Create an in-memory sliding-window rate limiter with bounded key capacity.
 * @param {{ maxRequests?: number, windowMs?: number, maxTrackedKeys?: number }} [options]
 */
export function createRateLimiter(options = {}) {
  const maxRequests = Math.max(1, Math.floor(options.maxRequests ?? 20));
  const windowMs = Math.max(1000, Math.floor(options.windowMs ?? 60_000));
  const maxTrackedKeys = Math.max(10, Math.floor(options.maxTrackedKeys ?? 1000));

  /** @type {Map<string, number[]>} */
  const buckets = new Map();

  function evictIfNeeded(nowMs) {
    if (buckets.size < maxTrackedKeys) return;
    const cutoff = nowMs - windowMs;
    for (const [key, timestamps] of buckets) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, fresh);
      }
      if (buckets.size < maxTrackedKeys) return;
    }
    // Still at capacity: drop oldest inserted key
    const oldestKey = buckets.keys().next().value;
    if (oldestKey !== undefined) {
      buckets.delete(oldestKey);
    }
  }

  return {
    /**
     * Check and record a request for `key` at `nowMs`.
     * @param {string} key
     * @param {number} [nowMs=Date.now()]
     */
    check(key, nowMs = Date.now()) {
      const id = typeof key === "string" && key.trim() ? key.trim() : "unknown";
      const cutoff = nowMs - windowMs;
      const existing = buckets.get(id) ?? [];
      const active = existing.filter((ts) => ts > cutoff);

      if (active.length >= maxRequests) {
        const oldestActive = active[0];
        const resetAtMs = oldestActive + windowMs;
        const retryAfterSec = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));
        buckets.set(id, active);
        return {
          allowed: false,
          remaining: 0,
          resetAtMs,
          retryAfterSec,
        };
      }

      if (!buckets.has(id)) {
        evictIfNeeded(nowMs);
      }
      active.push(nowMs);
      buckets.set(id, active);

      const resetAtMs = active[0] + windowMs;
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - active.length),
        resetAtMs,
        retryAfterSec: 0,
      };
    },

    size() {
      return buckets.size;
    },

    reset() {
      buckets.clear();
    },
  };
}

/**
 * Normalize a research query into a deterministic cache key.
 * @param {string} query
 * @returns {string}
 */
export function normalizeCacheKey(query) {
  if (typeof query !== "string") return "";
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Create a bounded LRU cache with per-entry TTL expiration.
 * @param {{ maxEntries?: number, ttlMs?: number }} [options]
 */
export function createTtlLruCache(options = {}) {
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 100));
  const ttlMs = Math.max(1000, Math.floor(options.ttlMs ?? 5 * 60_000));

  /** @type {Map<string, { value: any, expiresAt: number }>} */
  const store = new Map();
  let hits = 0;
  let misses = 0;

  return {
    get(rawKey, nowMs = Date.now()) {
      const key = normalizeCacheKey(rawKey);
      if (!key) {
        misses += 1;
        return undefined;
      }
      const entry = store.get(key);
      if (!entry) {
        misses += 1;
        return undefined;
      }
      if (entry.expiresAt <= nowMs) {
        store.delete(key);
        misses += 1;
        return undefined;
      }
      // Refresh LRU recency
      store.delete(key);
      store.set(key, entry);
      hits += 1;
      return entry.value;
    },

    set(rawKey, value, nowMs = Date.now()) {
      const key = normalizeCacheKey(rawKey);
      if (!key) return false;
      if (store.has(key)) {
        store.delete(key);
      } else if (store.size >= maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
      store.set(key, { value, expiresAt: nowMs + ttlMs });
      return true;
    },

    stats() {
      return { size: store.size, hits, misses };
    },

    clear() {
      store.clear();
      hits = 0;
      misses = 0;
    },
  };
}

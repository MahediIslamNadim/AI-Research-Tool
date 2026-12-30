import test from "node:test";
import assert from "node:assert/strict";

import {
  createRateLimiter,
  createTtlLruCache,
  extractClientIp,
  normalizeCacheKey,
} from "../lib/rateLimitAndCache.mjs";
import {
  formatResearchJson,
  formatResearchMarkdown,
} from "../lib/researchExport.mjs";

test("extractClientIp handles X-Forwarded-For, X-Real-IP, and missing headers", () => {
  assert.equal(
    extractClientIp({ "X-Forwarded-For": "203.0.113.5, 10.0.0.1" }),
    "203.0.113.5"
  );
  assert.equal(extractClientIp({ "x-real-ip": " 198.51.100.8 " }), "198.51.100.8");
  assert.equal(extractClientIp(new Headers({ "x-forwarded-for": "192.0.2.1" })), "192.0.2.1");
  assert.equal(extractClientIp(null), "unknown");
});

test("createRateLimiter enforces sliding window and recovers after expiry", () => {
  const limiter = createRateLimiter({ maxRequests: 2, windowMs: 10_000, maxTrackedKeys: 10 });
  const r1 = limiter.check("1.2.3.4", 1000);
  const r2 = limiter.check("1.2.3.4", 2000);
  const r3 = limiter.check("1.2.3.4", 3000);

  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSec >= 8);

  // After first timestamp (1000) falls out of 10_000ms window
  const r4 = limiter.check("1.2.3.4", 11_001);
  assert.equal(r4.allowed, true);
});

test("createRateLimiter bounds tracked key count to prevent memory exhaustion", () => {
  const limiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000, maxTrackedKeys: 10 });
  for (let i = 0; i < 25; i++) {
    limiter.check(`10.0.0.${i}`, 1000 + i);
  }
  assert.ok(limiter.size() <= 10);
});

test("createTtlLruCache normalizes keys, expires TTL entries, and evicts LRU", () => {
  assert.equal(normalizeCacheKey("  Quantum   Computing  "), "quantum computing");

  const cache = createTtlLruCache({ maxEntries: 2, ttlMs: 5000 });
  cache.set("First Query", { answer: "A" }, 1000);
  cache.set("Second Query", { answer: "B" }, 1000);

  // Access first query to make it most recently used
  assert.deepEqual(cache.get("  first   query ", 2000), { answer: "A" });

  // Inserting third evicts "second query" (LRU)
  cache.set("Third Query", { answer: "C" }, 2500);
  assert.equal(cache.get("second query", 2600), undefined);
  assert.deepEqual(cache.get("first query", 2600), { answer: "A" });

  // Expired after TTL
  assert.equal(cache.get("first query", 6001), undefined);
  assert.equal(cache.stats().hits, 2);
});

test("formatResearchMarkdown and formatResearchJson sanitize unsafe citation URLs", () => {
  const record = {
    query: "Compare STM32 vs ESP32",
    answer: "STM32 offers deterministic real-time timers; ESP32 includes Wi-Fi.",
    subQuestions: ["STM32 real-time timers", "ESP32 wireless stack"],
    hasContradictions: false,
    verificationNotes: ["Checked official datasheets"],
    exportedAt: "2026-12-31T00:00:00.000Z",
    sources: [
      { title: "ST [Official] Docs", url: "https://www.st.com/stm32" },
      { title: "XSS Attempt", url: "javascript:alert(1)" },
      { title: "Data URI", url: "data:text/html,<script>alert(1)</script>" },
    ],
  };

  const md = formatResearchMarkdown(record);
  assert.ok(md.includes("# Compare STM32 vs ESP32"));
  assert.ok(md.includes("1. [ST \\[Official\\] Docs](https://www.st.com/stm32)"));
  assert.ok(!md.includes("javascript:"));
  assert.ok(!md.includes("data:text/html"));

  const parsed = JSON.parse(formatResearchJson(record));
  assert.equal(parsed.sources.length, 1);
  assert.equal(parsed.sources[0].url, "https://www.st.com/stm32");
});

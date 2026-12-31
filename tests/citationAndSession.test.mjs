import test from "node:test";
import assert from "node:assert/strict";

import {
  auditCitationGrounding,
  canonicalizeSourceUrl,
  classifySourceTier,
  extractNormalizedDomain,
  parseCitationMatches,
  tokenizeAnswerCitations,
} from "../lib/citationEngine.mjs";
import {
  buildSessionTitle,
  createResearchSessionStore,
} from "../lib/sessionStore.mjs";

function createMemoryStorage(quotaBytes = Infinity) {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (String(v).length > quotaBytes) {
        const err = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        throw err;
      }
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("canonicalizeSourceUrl strips tracking params and blocks unsafe protocols", () => {
  assert.equal(
    canonicalizeSourceUrl(
      "https://www.arxiv.org/abs/2501.00001?utm_source=twitter&id=42&fbclid=xyz#section"
    ),
    "https://www.arxiv.org/abs/2501.00001?id=42"
  );
  assert.equal(canonicalizeSourceUrl("javascript:alert(1)"), null);
  assert.equal(canonicalizeSourceUrl("data:text/html,<b>x</b>"), null);
  assert.equal(canonicalizeSourceUrl("file:///etc/passwd"), null);
  assert.equal(extractNormalizedDomain("https://www.nature.com/articles/1"), "nature.com");
});

test("classifySourceTier categorizes government, academic, documentation, and web domains", () => {
  assert.equal(classifySourceTier("https://www.nasa.gov/missions"), "government");
  assert.equal(classifySourceTier("https://arxiv.org/abs/2401.12345"), "academic");
  assert.equal(classifySourceTier("https://mit.edu/research"), "academic");
  assert.equal(classifySourceTier("https://developer.mozilla.org/en-US/docs/Web"), "documentation");
  assert.equal(classifySourceTier("https://example.com/blog"), "web");
  assert.equal(classifySourceTier("javascript:void(0)"), "invalid");
});

test("parseCitationMatches expands ranges and ignores Markdown links", () => {
  const text = "Quantum gates [1] improve fidelity [2, 4-5]. See [Docs](https://example.com).";
  const matches = parseCitationMatches(text);
  assert.equal(matches.length, 2);
  assert.deepEqual(matches[0].indices, [1]);
  assert.deepEqual(matches[1].indices, [2, 4, 5]);
});

test("tokenizeAnswerCitations links valid sources and downgrades invalid or unsafe citations", () => {
  const sources = [
    { url: "https://arxiv.org/abs/1", title: "Quantum Paper" },
    { url: "javascript:alert(1)", title: "Malicious" },
  ];
  const tokens = tokenizeAnswerCitations("Claim A [1], unsafe [2], hallucinated [9].", sources);

  const citations = tokens.filter((t) => t.type === "citation");
  assert.equal(citations.length, 1);
  assert.equal(citations[0].index, 1);
  assert.equal(citations[0].url, "https://arxiv.org/abs/1");
  assert.equal(citations[0].tier, "academic");

  const fullText = tokens
    .filter((t) => t.type === "text")
    .map((t) => t.text)
    .join("");
  assert.ok(fullText.includes("[2]"));
  assert.ok(fullText.includes("[9]"));
});

test("auditCitationGrounding detects hallucinated citations, uncited sources, and domain diversity", () => {
  const sources = [
    { url: "https://www.nasa.gov/a", title: "NASA A" },
    { url: "https://nasa.gov/b", title: "NASA B" },
    { url: "https://arxiv.org/abs/123", title: "ArXiv" },
  ];
  const report = auditCitationGrounding("Fact one [1], fact two [3], bad ref [7].", sources);

  assert.deepEqual(report.citedIndices, [1, 3]);
  assert.deepEqual(report.uncitedIndices, [2]);
  assert.deepEqual(report.invalidIndices, [7]);
  assert.equal(report.hasHallucinatedCitations, true);
  assert.equal(report.uniqueDomains, 2);
  assert.equal(report.domainDiversityRatio, 0.667);
  assert.equal(report.sourceUtilizationRatio, 0.667);
  assert.equal(report.tierCounts.government, 2);
  assert.equal(report.tierCounts.academic, 1);
});

test("createResearchSessionStore persists, sanitizes URLs, bounds capacity, and searches sessions", () => {
  assert.equal(buildSessionTitle("  Compare   STM32 vs ESP32  "), "Compare STM32 vs ESP32");

  const storage = createMemoryStorage();
  const store = createResearchSessionStore(storage, {
    maxSessions: 2,
    maxMessagesPerSession: 4,
  });

  const saved = store.saveSession(
    {
      id: "s1",
      messages: [
        { id: "m1", role: "user", content: "Explain brushless motor KV rating" },
        {
          id: "m2",
          role: "assistant",
          content: "KV indicates RPM per volt [1].",
          phase: "done",
          sources: [
            { url: "https://docs.px4.io/main/en/?utm_medium=cpc", title: "PX4 Docs", content: "..." },
            { url: "javascript:alert(1)", title: "Bad", content: "" },
          ],
        },
      ],
    },
    "2026-12-31T10:00:00.000Z"
  );

  assert.equal(saved.title, "Explain brushless motor KV rating");
  assert.equal(saved.messages[1].sources.length, 1);
  assert.equal(saved.messages[1].sources[0].url, "https://docs.px4.io/main/en/");

  store.saveSession(
    { id: "s2", messages: [{ id: "m3", role: "user", content: "Fusion energy update" }] },
    "2026-12-31T10:05:00.000Z"
  );
  store.saveSession(
    { id: "s3", messages: [{ id: "m4", role: "user", content: "ESP8266 Mahony filter" }] },
    "2026-12-31T10:10:00.000Z"
  );

  // maxSessions=2 keeps most recent two (s3, s2)
  const listed = store.listSessions();
  assert.deepEqual(
    listed.map((s) => s.id),
    ["s3", "s2"]
  );
  assert.equal(store.searchSessions("mahony").length, 1);
  assert.equal(store.deleteSession("s2"), true);
  assert.equal(store.listSessions().length, 1);
});

test("createResearchSessionStore recovers cleanly from corrupt storage JSON and quota pressure", () => {
  const corruptStorage = createMemoryStorage();
  corruptStorage.setItem("ai_research_tool_sessions_v1", "{not-valid-json");
  const store1 = createResearchSessionStore(corruptStorage);
  assert.deepEqual(store1.listSessions(), []);

  // Quota-limited storage trims oldest sessions instead of throwing
  const tightStorage = createMemoryStorage(420);
  const store2 = createResearchSessionStore(tightStorage, { maxSessions: 10 });
  store2.saveSession({ id: "old", messages: [{ id: "1", role: "user", content: "A".repeat(120) }] });
  store2.saveSession({ id: "new", messages: [{ id: "2", role: "user", content: "B".repeat(120) }] });
  const remaining = store2.listSessions();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, "new");
});

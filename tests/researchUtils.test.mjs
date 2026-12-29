import test from "node:test";
import assert from "node:assert/strict";
import {
  consumeSseBuffer,
  deduplicateSources,
  extractJsonFromLlmOutput,
  sanitizeCitationUrl,
  validateResearchQuery,
} from "../lib/researchUtils.mjs";

test("validateResearchQuery trims valid strings and rejects invalid/oversized input", () => {
  assert.deepEqual(validateResearchQuery("  quantum computing  "), {
    ok: true,
    query: "quantum computing",
  });
  assert.equal(validateResearchQuery("   ").ok, false);
  assert.equal(validateResearchQuery(null).ok, false);
  assert.equal(validateResearchQuery(12345).ok, false);
  assert.equal(validateResearchQuery("a".repeat(2001)).ok, false);
  assert.equal(validateResearchQuery("a".repeat(2000)).ok, true);
});

test("sanitizeCitationUrl allows http/https and blocks dangerous protocols", () => {
  assert.equal(
    sanitizeCitationUrl("https://example.com/article?id=1"),
    "https://example.com/article?id=1"
  );
  assert.equal(sanitizeCitationUrl("http://example.org"), "http://example.org/");
  assert.equal(sanitizeCitationUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeCitationUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(sanitizeCitationUrl("not-a-url"), null);
  assert.equal(sanitizeCitationUrl(""), null);
});

test("extractJsonFromLlmOutput handles fenced JSON and prose-wrapped JSON", () => {
  assert.deepEqual(
    extractJsonFromLlmOutput('```json\n["q1", "q2"]\n```'),
    ["q1", "q2"]
  );
  assert.deepEqual(
    extractJsonFromLlmOutput('Sure! Here is the result:\n{"hasEnough": false}\nHope that helps.'),
    { hasEnough: false }
  );
  assert.equal(extractJsonFromLlmOutput("not json at all"), null);
});

test("deduplicateSources removes duplicate and unsafe URLs while preserving order", () => {
  const deduped = deduplicateSources([
    { url: "https://a.com/page", title: "A1" },
    { url: "javascript:alert(1)", title: "XSS" },
    { url: "https://a.com/page", title: "A2" },
    { url: "https://b.com/doc", title: "B" },
  ]);

  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].title, "A1");
  assert.equal(deduped[1].url, "https://b.com/doc");
});

test("consumeSseBuffer reconstructs JSON lines split across arbitrary TCP chunks", () => {
  const chunk1 = 'data: {"choices":[{"delta":{"content":"Hel';
  const r1 = consumeSseBuffer("", chunk1);
  assert.deepEqual(r1.deltas, []);
  assert.equal(r1.done, false);
  assert.equal(r1.remainder, chunk1);

  const chunk2 = 'lo "}}]}\ndata: {"choices":[{"delta":{"content":"world"}}]}\n';
  const r2 = consumeSseBuffer(r1.remainder, chunk2);
  assert.deepEqual(r2.deltas, ["Hello ", "world"]);
  assert.equal(r2.done, false);
  assert.equal(r2.remainder, "");

  const chunk3 = "data: [DONE]\n";
  const r3 = consumeSseBuffer(r2.remainder, chunk3);
  assert.deepEqual(r3.deltas, []);
  assert.equal(r3.done, true);
  assert.equal(r3.remainder, "");
});

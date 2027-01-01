import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const TMP_OUT = path.join(ROOT, ".test-build");
const TSC_BIN =
  process.env.TSC_BIN ||
  path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");

fs.rmSync(TMP_OUT, { recursive: true, force: true });
execFileSync(
  TSC_BIN,
  [
    "--ignoreConfig",
    "--outDir",
    TMP_OUT,
    "--target",
    "es2020",
    "--module",
    "commonjs",
    "--strict",
    path.join(ROOT, "lib/source-hygiene.ts"),
    path.join(ROOT, "lib/contradiction-analyzer.ts"),
  ],
  { stdio: "inherit" }
);

const hygiene = require(path.join(TMP_OUT, "source-hygiene.js"));
const contradiction = require(path.join(TMP_OUT, "contradiction-analyzer.js"));

test.after(() => {
  fs.rmSync(TMP_OUT, { recursive: true, force: true });
});

test("isSafePublicUrl allows public http/https and blocks SSRF/unsafe schemes", () => {
  assert.equal(hygiene.isSafePublicUrl("https://docs.python.org/3/"), true);
  assert.equal(hygiene.isSafePublicUrl("http://example.com/article"), true);

  // Blocked schemes & credentials
  assert.equal(hygiene.isSafePublicUrl("javascript:alert(1)"), false);
  assert.equal(hygiene.isSafePublicUrl("file:///etc/passwd"), false);
  assert.equal(hygiene.isSafePublicUrl("https://user:pass@example.com/"), false);

  // Blocked loopback, private, link-local, metadata, IPv6 ULA
  assert.equal(hygiene.isSafePublicUrl("http://localhost:3000/api"), false);
  assert.equal(hygiene.isSafePublicUrl("http://127.0.0.1/admin"), false);
  assert.equal(hygiene.isSafePublicUrl("http://169.254.169.254/latest/meta-data/"), false);
  assert.equal(hygiene.isSafePublicUrl("http://10.0.0.5/internal"), false);
  assert.equal(hygiene.isSafePublicUrl("http://192.168.1.1/"), false);
  assert.equal(hygiene.isSafePublicUrl("http://[::1]:8080/"), false);
  assert.equal(hygiene.isSafePublicUrl("http://metadata.google.internal/"), false);
});

test("canonicalizeUrl strips tracking params, fragments, default ports, and trailing slash", () => {
  const cleaned = hygiene.canonicalizeUrl(
    "HTTPS://Example.COM:443/blog/post/?utm_source=twitter&id=42&fbclid=abc#section-2"
  );
  assert.equal(cleaned, "https://example.com/blog/post?id=42");
  assert.equal(hygiene.canonicalizeUrl("http://127.0.0.1/secret"), null);
});

test("deduplicateSources filters unsafe URLs and keeps richest content per canonical URL", () => {
  const result = hygiene.deduplicateSources([
    {
      url: "https://example.com/report/?utm_medium=email",
      title: "Report",
      content: "Short snippet.",
    },
    {
      url: "https://example.com/report#top",
      title: "Full Report",
      content: "Much longer and more detailed research snippet with citations.",
    },
    {
      url: "http://169.254.169.254/latest/meta-data/",
      title: "Metadata",
      content: "Should be blocked",
    },
    {
      url: "https://arxiv.org/abs/2401.00001",
      title: "Paper",
      content: "Abstract text.",
    },
  ]);

  assert.equal(result.stats.totalInput, 4);
  assert.equal(result.stats.keptCount, 2);
  assert.equal(result.stats.filteredUnsafeCount, 1);
  assert.equal(result.stats.duplicatesRemoved, 1);
  assert.equal(result.stats.uniqueDomains, 2);
  assert.equal(result.sources[0].url, "https://example.com/report");
  assert.match(result.sources[0].content, /Much longer/);
});

test("analyzeSourceContradictions flags divergent percentages and USD figures across domains", () => {
  const summary = contradiction.analyzeSourceContradictions([
    {
      url: "https://source-a.com/market",
      title: "2022 Market Report",
      content: "Adoption reached 30% with revenue of $10 million in 2022.",
    },
    {
      url: "https://source-b.org/study",
      title: "2026 Market Update",
      content: "Adoption reached 65% with revenue of $25 million in 2026.",
    },
  ]);

  assert.equal(summary.has_contradictions, true);
  assert.equal(summary.conflicts.length, 2);
  assert.equal(summary.oldestYearMentioned, 2022);
  assert.equal(summary.newestYearMentioned, 2026);
  assert.ok(summary.verification_notes.some((n) => n.includes("Sources span multiple years")));
});

test("analyzeSourceContradictions reports no contradiction when independent sources agree", () => {
  const summary = contradiction.analyzeSourceContradictions([
    {
      url: "https://alpha.example/2026",
      title: "Alpha 2026",
      content: "Efficiency improved by 40% with $50 million funding in 2026.",
    },
    {
      url: "https://beta.example/2026",
      title: "Beta 2026",
      content: "Independent audit confirms 42% efficiency gain and $52 million in 2026.",
    },
  ]);

  assert.equal(summary.has_contradictions, false);
  assert.equal(summary.conflicts.length, 0);
  assert.equal(summary.newestYearMentioned, 2026);
});

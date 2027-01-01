import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEvidenceMatrix,
  extractDomain,
  formatEvidenceMatrixMarkdown,
} from "../evidence-matrix.ts";

test("extractDomain strips www and handles invalid URLs", () => {
  assert.equal(extractDomain("https://www.Nature.com/articles/s123"), "nature.com");
  assert.equal(extractDomain("not-a-url"), "unknown");
});

test("buildEvidenceMatrix scores multi-domain support, single-source, and unsupported claims", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const sources = [
    {
      id: "S1",
      title: "Battery Energy Density Study",
      url: "https://www.nature.com/battery-study",
      snippet: "Solid state lithium batteries achieved 450 Wh/kg energy density in laboratory tests.",
      publishedAt: "2026-12-20T00:00:00Z",
    },
    {
      id: "S2",
      title: "IEEE Energy Review",
      url: "https://spectrum.ieee.org/solid-state-update",
      snippet: "Recent solid state lithium batteries demonstrated 450 Wh/kg energy density under controlled conditions.",
      publishedAt: "2026-11-15T00:00:00Z",
    },
    {
      id: "S3",
      title: "Solar Thermal Notes",
      url: "https://example.org/solar",
      snippet: "Concentrated solar power plants store heat using molten salt tanks.",
      publishedAt: "2024-01-01T00:00:00Z",
    },
  ];

  const claims = [
    "Solid state lithium batteries reached 450 Wh/kg energy density",
    "Concentrated solar plants store heat using molten salt",
    "Warp drives enable faster than light interstellar travel",
  ];

  const report = buildEvidenceMatrix(claims, sources, now);
  assert.equal(report.totalClaims, 3);
  assert.equal(report.supportedClaims, 2);
  assert.equal(report.unsupportedClaims, 1);
  assert.equal(report.uniqueSourceDomains, 3);
  assert.equal(report.domainDiversityScore, 1);
  assert.equal(report.evaluations[0].confidence, "high");
  assert.equal(report.evaluations[1].confidence, "medium");
  assert.equal(report.evaluations[2].confidence, "unsupported");

  const md = formatEvidenceMatrixMarkdown(report);
  assert.ok(md.includes("# Evidence Matrix Report"));
  assert.ok(md.includes("nature.com, spectrum.ieee.org"));
});

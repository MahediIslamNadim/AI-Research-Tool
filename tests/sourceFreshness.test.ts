import assert from "node:assert/strict";
import {
  detectTemporalIntent,
  rankSourcesWithFreshness,
  scoreSourceFreshness,
} from "../lib/sourceFreshness";

const NOW = "2027-01-02T10:00:00Z";

assert.equal(detectTemporalIntent("latest Bitcoin price today"), "realtime");
assert.equal(detectTemporalIntent("best Next.js hosting comparison"), "recent");
assert.equal(detectTemporalIntent("how does binary search work"), "evergreen");

const freshRt = scoreSourceFreshness("2027-01-01T00:00:00Z", "realtime", NOW);
assert.equal(freshRt.status, "fresh");
assert.equal(freshRt.freshnessScore, 1.0);

const staleRt = scoreSourceFreshness("2024-05-01T00:00:00Z", "realtime", NOW);
assert.equal(staleRt.status, "stale");
assert.equal(staleRt.freshnessScore, 0.15);

const { intent, ranked } = rankSourcesWithFreshness(
  [
    {
      id: "old-high-rel",
      url: "https://example.com/2023-pricing",
      title: "2023 API Pricing",
      relevanceScore: 0.95,
      publishedAt: "2023-03-01T00:00:00Z",
    },
    {
      id: "new-good-rel",
      url: "https://example.com/2027-pricing",
      title: "2027 Live API Pricing",
      relevanceScore: 0.85,
      publishedAt: "2027-01-01T00:00:00Z",
    },
  ],
  "current OpenRouter API price",
  NOW
);

assert.equal(intent, "realtime");
assert.equal(ranked[0].id, "new-good-rel");
assert.equal(ranked[0].staleWarning, false);
assert.equal(ranked[1].staleWarning, true);

console.log("All sourceFreshness tests passed!");

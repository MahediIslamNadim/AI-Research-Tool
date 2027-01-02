export type TemporalIntent = "realtime" | "recent" | "evergreen";
export type FreshnessStatus = "fresh" | "aging" | "stale" | "undated";

export interface ResearchSourceInput {
  id: string;
  url: string;
  title: string;
  relevanceScore: number; // 0.0 to 1.0
  publishedAt?: string | null; // ISO-8601 date string
}

export interface FreshnessEvaluation {
  ageDays: number | null;
  freshnessScore: number;
  status: FreshnessStatus;
}

export interface RankedFreshSource extends ResearchSourceInput {
  freshness: FreshnessEvaluation;
  blendedScore: number;
  staleWarning: boolean;
}

const REALTIME_RE =
  /\b(today|now|live|latest|breaking|current|price|stock|weather|score|2026|2027|release notes|status|outage)\b/i;
const RECENT_RE =
  /\b(best|top|compare|comparison|vs\.?|review|benchmark|pricing|roadmap|recommended|alternatives)\b/i;

export function detectTemporalIntent(query: string): TemporalIntent {
  const normalized = (query || "").trim();
  if (!normalized) return "evergreen";
  if (REALTIME_RE.test(normalized)) return "realtime";
  if (RECENT_RE.test(normalized)) return "recent";
  return "evergreen";
}

export function scoreSourceFreshness(
  publishedAt: string | null | undefined,
  intent: TemporalIntent,
  nowIso: string = new Date().toISOString()
): FreshnessEvaluation {
  if (!publishedAt) {
    const undatedScore = intent === "realtime" ? 0.25 : intent === "recent" ? 0.45 : 0.75;
    return { ageDays: null, freshnessScore: undatedScore, status: "undated" };
  }

  const pubMs = Date.parse(publishedAt);
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(pubMs) || Number.isNaN(nowMs)) {
    return { ageDays: null, freshnessScore: 0.3, status: "undated" };
  }

  const ageDays = Math.max(0, Math.floor((nowMs - pubMs) / 86_400_000));

  if (intent === "realtime") {
    if (ageDays <= 7) return { ageDays, freshnessScore: 1.0, status: "fresh" };
    if (ageDays <= 30) return { ageDays, freshnessScore: 0.75, status: "fresh" };
    if (ageDays <= 90) return { ageDays, freshnessScore: 0.45, status: "aging" };
    return { ageDays, freshnessScore: 0.15, status: "stale" };
  }

  if (intent === "recent") {
    if (ageDays <= 180) return { ageDays, freshnessScore: 1.0, status: "fresh" };
    if (ageDays <= 365) return { ageDays, freshnessScore: 0.75, status: "fresh" };
    if (ageDays <= 730) return { ageDays, freshnessScore: 0.45, status: "aging" };
    return { ageDays, freshnessScore: 0.2, status: "stale" };
  }

  if (ageDays <= 1095) return { ageDays, freshnessScore: 1.0, status: "fresh" };
  if (ageDays <= 2190) return { ageDays, freshnessScore: 0.8, status: "aging" };
  return { ageDays, freshnessScore: 0.65, status: "aging" };
}

export function rankSourcesWithFreshness(
  sources: ResearchSourceInput[],
  query: string,
  nowIso: string = new Date().toISOString()
): { intent: TemporalIntent; ranked: RankedFreshSource[] } {
  const intent = detectTemporalIntent(query);
  const weights =
    intent === "realtime"
      ? { rel: 0.55, fresh: 0.45 }
      : intent === "recent"
      ? { rel: 0.75, fresh: 0.25 }
      : { rel: 0.92, fresh: 0.08 };

  const ranked: RankedFreshSource[] = sources.map((src) => {
    const clampedRel = Math.max(0, Math.min(1, Number(src.relevanceScore) || 0));
    const freshness = scoreSourceFreshness(src.publishedAt, intent, nowIso);
    const blendedScore = Number(
      (clampedRel * weights.rel + freshness.freshnessScore * weights.fresh).toFixed(4)
    );
    const staleWarning =
      intent === "realtime" && (freshness.status === "stale" || freshness.status === "undated");

    return {
      ...src,
      relevanceScore: clampedRel,
      freshness,
      blendedScore,
      staleWarning,
    };
  });

  ranked.sort((a, b) => b.blendedScore - a.blendedScore);
  return { intent, ranked };
}

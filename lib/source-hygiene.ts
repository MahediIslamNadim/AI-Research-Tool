import type { Source } from "./types";

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "spm",
  "si",
]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

function isPrivateOrReservedIPv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;

  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10/8, 127/8
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIPv6(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!clean.includes(":")) return false;
  if (clean === "::" || clean === "::1") return true;
  if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA fc00::/7
  if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
    return true; // Link-local fe80::/10
  }
  if (clean.startsWith("::ffff:")) {
    const mapped = clean.slice("::ffff:".length);
    if (isPrivateOrReservedIPv4(mapped)) return true;
  }
  return false;
}

/**
 * Strict SSRF and scheme guard for external research source URLs.
 * Allows only public http/https URLs without embedded credentials or internal hosts.
 */
export function isSafePublicUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host)) return false;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
    return false;
  }
  if (isPrivateOrReservedIPv4(host) || isPrivateOrReservedIPv6(host)) return false;

  return true;
}

/**
 * Canonicalizes a safe public URL by stripping tracking query parameters,
 * fragments, default ports, and redundant trailing slashes.
 * Returns null if the URL is invalid or fails SSRF safety checks.
 */
export function canonicalizeUrl(rawUrl: string): string | null {
  if (!isSafePublicUrl(rawUrl)) return null;
  const parsed = new URL(rawUrl.trim());

  parsed.hash = "";
  parsed.hostname = parsed.hostname.toLowerCase();
  if (
    (parsed.protocol === "http:" && parsed.port === "80") ||
    (parsed.protocol === "https:" && parsed.port === "443")
  ) {
    parsed.port = "";
  }

  const keptParams: [string, string][] = [];
  parsed.searchParams.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) return;
    keptParams.push([key, value]);
  });
  keptParams.sort(([a], [b]) => a.localeCompare(b));
  parsed.search = "";
  for (const [k, v] of keptParams) {
    parsed.searchParams.append(k, v);
  }

  if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }

  return parsed.toString();
}

export interface DeduplicationStats {
  totalInput: number;
  keptCount: number;
  filteredUnsafeCount: number;
  duplicatesRemoved: number;
  uniqueDomains: number;
}

export interface DeduplicationResult {
  sources: Source[];
  stats: DeduplicationStats;
}

/**
 * Filters unsafe URLs and deduplicates sources by canonical URL, retaining the
 * entry with the most substantive content snippet for each canonical URL.
 */
export function deduplicateSources(sources: Source[]): DeduplicationResult {
  const byCanonical = new Map<string, Source>();
  let filteredUnsafeCount = 0;
  let duplicatesRemoved = 0;

  for (const src of sources) {
    const canonical = canonicalizeUrl(src.url);
    if (!canonical) {
      filteredUnsafeCount += 1;
      continue;
    }

    const normalized: Source = {
      url: canonical,
      title: (src.title || "").trim() || new URL(canonical).hostname,
      content: (src.content || "").trim(),
    };

    const existing = byCanonical.get(canonical);
    if (!existing) {
      byCanonical.set(canonical, normalized);
    } else {
      duplicatesRemoved += 1;
      if (normalized.content.length > existing.content.length) {
        byCanonical.set(canonical, {
          url: canonical,
          title: normalized.title || existing.title,
          content: normalized.content,
        });
      }
    }
  }

  const deduped = Array.from(byCanonical.values());
  const domains = new Set(deduped.map((s) => new URL(s.url).hostname));

  return {
    sources: deduped,
    stats: {
      totalInput: sources.length,
      keptCount: deduped.length,
      filteredUnsafeCount,
      duplicatesRemoved,
      uniqueDomains: domains.size,
    },
  };
}

// Tavily search wrapper
const TAVILY_BASE = "https://api.tavily.com";
const DEFAULT_TIMEOUT_MS = 25_000;

export interface TavilyResult {
  title: string;
  url: string;
  content: string;
  score: number;
}

export interface TavilyResponse {
  query: string;
  results: TavilyResult[];
}

export async function search(
  query: string,
  options: {
    maxResults?: number;
    searchDepth?: "basic" | "advanced";
    includeRawContent?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<TavilyResult[]> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("TAVILY_API_KEY environment variable is not set");
  }

  const {
    maxResults = 8,
    searchDepth = "advanced",
    includeRawContent = true,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  const res = await fetch(`${TAVILY_BASE}/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: searchDepth,
      include_raw_content: includeRawContent,
      max_results: maxResults,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Tavily error ${res.status}: ${err}`);
  }

  const data: TavilyResponse = await res.json();
  return data.results ?? [];
}

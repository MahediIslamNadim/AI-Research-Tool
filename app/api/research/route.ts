import { NextRequest } from "next/server";
import * as https from "https";
import { Source } from "@/lib/types";
import { MODELS } from "@/lib/openrouter";
import {
  consumeSseBuffer,
  deduplicateSources,
  extractJsonFromLlmOutput,
  validateResearchQuery,
} from "@/lib/researchUtils";

export const runtime = "nodejs";
export const maxDuration = 180;

function httpsFetch(url: string, options: any): Promise<{ ok: boolean; json: () => Promise<any>; status: number }> {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const req = https.request(
      {
        hostname: urlObj.hostname,
        path: urlObj.pathname + urlObj.search,
        method: options.method || "GET",
        headers: options.headers || {},
        timeout: 15000,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            json: async () => JSON.parse(body),
          });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("Request timeout"));
    });
    req.on("error", (e) => reject(e));
    if (options.body) req.write(options.body);
    req.end();
  });
}

function httpsFetchStream(url: string, options: any): Promise<{ body: NodeJS.ReadableStream }> {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const req = https.request(
      {
        hostname: urlObj.hostname,
        path: urlObj.pathname + urlObj.search,
        method: "POST",
        headers: options.headers || {},
        timeout: 120000,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 400) {
          let errBody = "";
          res.on("data", (chunk) => {
            if (errBody.length < 2000) errBody += chunk;
          });
          res.on("end", () => {
            reject(new Error(`OpenRouter HTTP ${status}: ${errBody.slice(0, 300)}`));
          });
          res.on("error", (e) => reject(e));
          return;
        }
        resolve({ body: res as unknown as NodeJS.ReadableStream });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("Stream request timeout"));
    });
    req.on("error", (e) => reject(e));
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function callOpenRouter(
  messages: any[],
  model: string,
  maxTokens: number = 2048,
  temperature: number = 0.3
): Promise<string> {
  // Tiered fallback: if primary model fails with 429, try fallback chain
  const fallbackChain: Record<string, string[]> = {
    [MODELS.cheap]: [MODELS.strong],
    [MODELS.mid]: [MODELS.strong],
    [MODELS.strong]: [],
  };
  const fallbacks = fallbackChain[model] || [];
  const modelsToTry = [model, ...fallbacks];

  for (let i = 0; i < modelsToTry.length; i++) {
    const tryModel = modelsToTry[i];
    try {
      const result = await callOpenRouterInner(messages, tryModel, maxTokens, temperature);
      if (tryModel !== model) {
        console.log(`[ModelRouter] Fallback: ${model} → ${tryModel}`);
      }
      return result;
    } catch (err: any) {
      const msg = String(err?.message || "").toLowerCase();
      const isRateLimit = msg.includes("429") || msg.includes("rate limit");
      const hasMoreFallbacks = i < modelsToTry.length - 1;
      if (isRateLimit && hasMoreFallbacks) {
        console.warn(`[ModelRouter] Rate limited on ${tryModel}, trying fallback...`);
        continue;
      }
      throw err;
    }
  }
  throw new Error(`All models failed. Started with: ${model}`);
}

async function callOpenRouterInner(
  messages: any[],
  model: string,
  maxTokens: number = 2048,
  temperature: number = 0.3
): Promise<string> {
  const res = await httpsFetchStream("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.OPENROUTER_API_KEY,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "AI Research Tool",
    },
    body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: true }),
  });

  let answer = "";
  let sseBuffer = "";
  const decoder = new TextDecoder();
  const reader = res.body as unknown as AsyncIterable<Uint8Array>;
  for await (const chunk of reader) {
    const text = decoder.decode(chunk, { stream: true });
    const { deltas, done, remainder } = consumeSseBuffer(sseBuffer, text);
    if (deltas.length > 0) answer += deltas.join("");
    sseBuffer = remainder;
    if (done) break;
  }

  // Flush any trailing bytes/line from the SSE stream
  const tail = decoder.decode();
  if (tail || sseBuffer) {
    const { deltas } = consumeSseBuffer(sseBuffer, `${tail}\n`);
    if (deltas.length > 0) answer += deltas.join("");
  }

  return answer;
}

async function tavilySearch(query: string, maxResults: number = 5): Promise<any[]> {
  try {
    const res = await httpsFetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: process.env.TAVILY_API_KEY,
        query,
        max_results: maxResults,
        search_depth: "advanced",
        include_raw_content: true,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      return data.results || [];
    }
  } catch { /* skip */ }
  return [];
}

// Agentic research loop
async function agenticResearch(query: string) {
  const subQuestionsUsed: string[] = [];
  const allResults: any[] = [];

  // Step 1: Decompose
  const decomposePrompt = `Decompose this research query into 2-4 specific sub-questions that together cover the full scope. Return ONLY a JSON array of strings. If simple, return ["${query}"].

Query: "${query}"`;

  let subQuestions: string[] = [query];
  try {
    const result = await callOpenRouter(
      [{ role: "user", content: decomposePrompt }],
      MODELS.cheap,
      512,
      0.3
    );
    const parsed = extractJsonFromLlmOutput(result);
    if (Array.isArray(parsed)) {
      const validSubQuestions = parsed.filter(
        (q): q is string => typeof q === "string" && q.trim().length > 0
      );
      if (validSubQuestions.length > 0) {
        subQuestions = validSubQuestions;
      }
    }
  } catch { /* fallback to original query */ }

  // Step 2: Search each sub-question in parallel
  const initialTargets = subQuestions.slice(0, 4);
  const initialBatches = await Promise.all(
    initialTargets.map(async (sq) => ({
      sq,
      results: await tavilySearch(sq, 5),
    }))
  );
  for (const batch of initialBatches) {
    if (batch.results.length > 0) {
      allResults.push(...batch.results);
      subQuestionsUsed.push(batch.sq);
    }
  }

  // Step 3: Deduplicate and sanitize URLs
  let uniqueResults = deduplicateSources(allResults);

  // Step 4: Gap check
  const contentPreview = uniqueResults
    .slice(0, 10)
    .map((r: any) => (r.content || "").slice(0, 200))
    .join("\n---\n");

  let hasEnough = true;
  try {
    const gapResult = await callOpenRouter(
      [
        {
          role: "system",
          content: `Check if there is enough information to fully answer the query. Respond with ONLY: {"hasEnough": true/false}`,
        },
        {
          role: "user",
          content: `Query: "${query}"\n\nCollected content:\n${contentPreview}`,
        },
      ],
      MODELS.cheap,
      100,
      0.2
    );
    const parsed = extractJsonFromLlmOutput(gapResult);
    if (parsed && typeof parsed === "object") {
      hasEnough = parsed.hasEnough !== false;
    }
  } catch { /* assume enough */ }

  // Step 5: If not enough, run follow-up searches in parallel
  if (!hasEnough && subQuestions.length < 6) {
    const followUpPrompt = `Based on what we've searched so far, what additional search query would fill information gaps? Return ONLY a JSON array with 1-2 questions. If no gaps, return [].`;

    try {
      const followUpResult = await callOpenRouter(
        [
          { role: "system", content: followUpPrompt },
          { role: "user", content: `Query: "${query}"\nAlready searched: ${JSON.stringify(subQuestionsUsed)}` },
        ],
        MODELS.cheap,
        200,
        0.4
      );
      const followUps = extractJsonFromLlmOutput(followUpResult);
      if (Array.isArray(followUps)) {
        const validFollowUps = followUps
          .filter((fq): fq is string => typeof fq === "string" && fq.trim().length > 0)
          .slice(0, 2);
        const followUpBatches = await Promise.all(
          validFollowUps.map(async (fq) => ({
            fq,
            results: await tavilySearch(fq, 5),
          }))
        );
        for (const batch of followUpBatches) {
          if (batch.results.length > 0) {
            uniqueResults.push(...batch.results);
            subQuestionsUsed.push(batch.fq);
          }
        }
        uniqueResults = deduplicateSources(uniqueResults);
      }
    } catch { /* skip follow-ups */ }
  }

  // Step 6: Synthesize final answer
  const sourcesSection = uniqueResults
    .map(
      (r: any, i: number) =>
        `[${i + 1}] ${r.title}\nURL: ${r.url}\n${(r.content || "").slice(0, 800)}`
    )
    .join("\n\n");

  const synthesisMessages = [
    {
      role: "system",
      content: `You are a research answer synthesizer. Write a comprehensive answer with inline citations like [1], [2] mapped to the source list.

Rules:
- Use inline citations after claims from specific sources.
- Be thorough but concise. Use paragraphs or bullet points.
- If sources conflict, note the disagreement.
- Output in markdown.`,
    },
    {
      role: "user",
      content: `Query: "${query}"

Sources:
${sourcesSection}

Write a comprehensive answer:`,
    },
  ];

  const answer = await callOpenRouter(synthesisMessages, MODELS.strong, 4096, 0.7);

  // Step 7: Verification pass — cross-source contradiction check
  const verificationContent = uniqueResults
    .slice(0, 15)
    .map((r: any, i: number) => `[${i + 1}] ${r.title}\n${(r.content || "").slice(0, 400)}`)
    .join("\n\n");

  const verificationMessages = [
    {
      role: "system",
      content: `You are a fact-checking assistant. Given a draft research answer and its sources, check for contradictions BETWEEN the sources.

Rules:
- Only flag contradictions if sources directly disagree on a specific factual claim.
- Do NOT flag differences in opinion, perspective, or emphasis — only hard factual contradictions.
- Respond with ONLY a JSON object: {"hasContradictions": true/false, "notes": ["note about contradiction 1", "note 2"]}`,
    },
    {
      role: "user",
      content: `Draft answer:\n${answer}\n\nSources:\n${verificationContent}`,
    },
  ];

  let hasContradictions = false;
  let verificationNotes: string[] = [];

  try {
    const verifyResult = await callOpenRouter(verificationMessages, MODELS.mid, 512, 0.2);
    const verifyParsed = extractJsonFromLlmOutput(verifyResult);
    if (verifyParsed && typeof verifyParsed === "object") {
      hasContradictions = verifyParsed.hasContradictions === true;
      verificationNotes = Array.isArray(verifyParsed.notes)
        ? verifyParsed.notes.filter((n: unknown): n is string => typeof n === "string" && n.trim().length > 0)
        : [];
    }
  } catch { /* skip verification on failure */ }

  const sources: Source[] = uniqueResults.map((r: any) => ({
    url: r.url,
    title: r.title,
    content: (r.content || "").slice(0, 200),
  }));

  return { answer, sources, subQuestionsUsed, hasContradictions, verificationNotes };
}

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON request body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const validation = validateResearchQuery(body?.query);
  if (!validation.ok) {
    return new Response(JSON.stringify({ error: validation.error }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const query = validation.query;

  // Check API keys early for graceful error
  if (!process.env.OPENROUTER_API_KEY) {
    return new Response(JSON.stringify({ error: "OPENROUTER_API_KEY not configured" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (!process.env.TAVILY_API_KEY) {
    return new Response(JSON.stringify({ error: "TAVILY_API_KEY not configured" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  // SSE streaming response
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: any) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      try {
        // Step 1-6: Run full research pipeline (non-streaming for search/decompose/verify)
        const result = await agenticResearch(query);

        if (!result.answer) {
          throw new Error("No response from synthesis model");
        }

        // Step 7: Stream the answer word-by-word for typewriter effect
        const words = result.answer.split(/(\s+)/);
        for (const word of words) {
          send("chunk", { text: word });
          // Small delay for visual effect (remove if too slow)
          await new Promise((r) => setTimeout(r, 15));
        }

        // Step 8: Send completion with metadata
        send("done", {
          sources: result.sources,
          sub_questions_used: result.subQuestionsUsed,
          has_contradictions: result.hasContradictions,
          verification_notes: result.verificationNotes,
        });

        controller.close();
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Internal server error";
        console.error("Research pipeline error:", message);
        send("error", { message });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

// OpenRouter API wrapper + model routing
const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
const DEFAULT_TIMEOUT_MS = 60_000;

export const MODELS = {
  // Decompose uses nemotron (larger free model)
  cheap: "nvidia/nemotron-3-super-120b-a12b:free",
  // Gemma for verification
  mid: "google/gemma-4-31b-it:free",
  // Final synthesis
  strong: "openrouter/owl-alpha",
} as const;

export type ModelTier = keyof typeof MODELS;

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface ChatOptions {
  model?: string;
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  timeoutMs?: number;
}

export async function chat(
  messages: ChatMessage[],
  options: ChatOptions = {}
) {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY environment variable is not set");
  }

  const {
    model = MODELS.strong,
    temperature = 0.7,
    max_tokens = 4096,
    stream = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  const res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages,
      temperature,
      max_tokens,
      stream,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenRouter error ${res.status}: ${err}`);
  }

  return res;
}

// Streaming version — returns a ReadableStream of text chunks with proper SSE line buffering
export async function chatStream(
  messages: ChatMessage[],
  options: Omit<ChatOptions, "stream"> = {}
): Promise<ReadableStream<string>> {
  const res = await chat(messages, { ...options, stream: true });

  if (!res.body) throw new Error("No response body");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  return new ReadableStream<string>({
    async pull(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            const trailing = buffer.trim();
            if (trailing.startsWith("data: ")) {
              const data = trailing.slice(6).trim();
              if (data && data !== "[DONE]") {
                try {
                  const parsed = JSON.parse(data);
                  const delta = parsed.choices?.[0]?.delta?.content;
                  if (delta) controller.enqueue(delta);
                } catch {
                  // skip malformed trailing JSON
                }
              }
            }
            controller.close();
            return;
          }

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          let emitted = false;
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data: ")) continue;
            const data = line.slice(6).trim();
            if (data === "[DONE]") {
              controller.close();
              await reader.cancel();
              return;
            }
            try {
              const parsed = JSON.parse(data);
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                controller.enqueue(delta);
                emitted = true;
              }
            } catch {
              // skip malformed JSON event
            }
          }

          if (emitted) return;
        }
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel() {
      await reader.cancel();
    },
  });
}

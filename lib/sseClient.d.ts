export interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

export interface SseParser {
  feed(chunk: string): ParsedSseEvent[];
  flush(): ParsedSseEvent[];
}

export function createMessageId(): string;
export function createSseParser(): SseParser;

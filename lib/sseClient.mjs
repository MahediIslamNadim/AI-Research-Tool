/**
 * Incremental Server-Sent Events (SSE) parser with cross-chunk line buffering
 * and safe client message ID generation.
 */

export function createMessageId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Stateful SSE parser that buffers incomplete lines across arbitrary chunk boundaries.
 */
export function createSseParser() {
  let buffer = "";
  let currentEvent = "";

  function processLine(rawLine, events) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      currentEvent = "";
      return;
    }
    if (line.startsWith(":")) {
      return;
    }
    if (line.startsWith("event:")) {
      currentEvent = line.slice(6).trim();
      return;
    }
    if (line.startsWith("data:")) {
      const payload = line.slice(5).trimStart();
      if (!payload) return;
      try {
        const data = JSON.parse(payload);
        events.push({ event: currentEvent || "message", data });
      } catch {
        // Ignore malformed JSON frames rather than aborting the stream
      }
    }
  }

  return {
    /**
     * Feed a decoded text chunk and return all complete SSE events parsed so far.
     */
    feed(chunk) {
      const events = [];
      if (typeof chunk !== "string" || chunk.length === 0) return events;
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        processLine(line, events);
      }
      return events;
    },

    /**
     * Flush any remaining buffered line at EOF.
     */
    flush() {
      const events = [];
      if (buffer.length > 0) {
        processLine(buffer, events);
        buffer = "";
      }
      currentEvent = "";
      return events;
    },
  };
}

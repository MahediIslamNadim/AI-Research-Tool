import test from "node:test";
import assert from "node:assert/strict";

import { createMessageId, createSseParser } from "../lib/sseClient.mjs";

test("createSseParser reassembles JSON payloads split across arbitrary chunks", () => {
  const parser = createSseParser();
  const part1 = 'event: chunk\ndata: {"text":"Hello ';
  const part2 = 'world"}\n\nevent: done\ndata: {"sources":[{"title":"Docs","url":"https://example.com"}]';
  const part3 = ',"has_contradictions":false}\n\n';

  assert.deepEqual(parser.feed(part1), []);
  assert.deepEqual(parser.feed(part2), [
    { event: "chunk", data: { text: "Hello world" } },
  ]);
  assert.deepEqual(parser.feed(part3), [
    {
      event: "done",
      data: {
        sources: [{ title: "Docs", url: "https://example.com" }],
        has_contradictions: false,
      },
    },
  ]);
  assert.deepEqual(parser.flush(), []);
});

test("createSseParser handles CRLF line endings, comments, and trailing EOF frame", () => {
  const parser = createSseParser();
  const raw = ': keepalive\r\nevent: chunk\r\ndata: {"text":"A"}\r\n\r\nevent: error\r\ndata: {"message":"rate limited"}';

  assert.deepEqual(parser.feed(raw), [
    { event: "chunk", data: { text: "A" } },
  ]);
  assert.deepEqual(parser.flush(), [
    { event: "error", data: { message: "rate limited" } },
  ]);
});

test("createSseParser skips malformed JSON without dropping subsequent events", () => {
  const parser = createSseParser();
  const raw = 'event: chunk\ndata: {not-json}\n\nevent: chunk\ndata: {"text":"ok"}\n\n';

  assert.deepEqual(parser.feed(raw), [
    { event: "chunk", data: { text: "ok" } },
  ]);
});

test("createMessageId returns unique non-empty identifiers", () => {
  const a = createMessageId();
  const b = createMessageId();
  assert.equal(typeof a, "string");
  assert.ok(a.length > 8);
  assert.notEqual(a, b);
});

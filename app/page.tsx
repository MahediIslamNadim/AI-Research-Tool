"use client";

import { useState, useRef, useEffect } from "react";
import ChatInput from "@/components/ChatInput";
import MessageList from "@/components/MessageList";
import { Message, Source } from "@/lib/types";
import { createMessageId, createSseParser, ParsedSseEvent } from "@/lib/sseClient.mjs";

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleStop = () => {
    abortControllerRef.current?.abort();
  };

  const handleSend = async (query: string) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const userMsg: Message = {
      id: createMessageId(),
      role: "user",
      content: query,
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    const assistantId = createMessageId();
    setMessages((prev) => [
      ...prev,
      {
        id: assistantId,
        role: "assistant",
        content: "",
        sources: [],
        subQuestions: [],
        phase: "searching",
      },
    ]);

    let accumulated = "";
    let streamSources: Source[] = [];
    let streamSubQuestions: string[] = [];
    let streamHasContradictions = false;
    let streamVerificationNotes: string[] = [];

    const applyEvents = (events: ParsedSseEvent[]) => {
      for (const { event, data } of events) {
        if (event === "chunk" && typeof data.text === "string") {
          accumulated += data.text;
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantId
                ? {
                    ...msg,
                    content: accumulated,
                    phase: "writing",
                  }
                : msg
            )
          );
        } else if (event === "done") {
          streamSources = Array.isArray(data.sources) ? (data.sources as Source[]) : [];
          streamSubQuestions = Array.isArray(data.sub_questions_used)
            ? (data.sub_questions_used as string[])
            : [];
          streamHasContradictions = Boolean(data.has_contradictions);
          streamVerificationNotes = Array.isArray(data.verification_notes)
            ? (data.verification_notes as string[])
            : [];
        } else if (event === "error") {
          throw new Error(typeof data.message === "string" ? data.message : "Stream error");
        }
      }
    };

    try {
      const res = await fetch("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Server error: ${res.status}`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("No response stream");

      const decoder = new TextDecoder();
      const parser = createSseParser();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        applyEvents(parser.feed(text));
      }

      const trailing = decoder.decode();
      if (trailing) {
        applyEvents(parser.feed(trailing));
      }
      applyEvents(parser.flush());

      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === assistantId
            ? {
                ...msg,
                content: accumulated || "Sorry, I couldn't find an answer.",
                sources: streamSources,
                subQuestions: streamSubQuestions,
                hasContradictions: streamHasContradictions,
                verificationNotes: streamVerificationNotes,
                phase: "done",
              }
            : msg
        )
      );
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      const errMessage = err instanceof Error ? err.message : "Unknown error";
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === assistantId
            ? {
                ...msg,
                content: isAbort
                  ? accumulated || "Research stopped."
                  : `Error: ${errMessage}`,
                sources: streamSources,
                subQuestions: streamSubQuestions,
                hasContradictions: streamHasContradictions,
                verificationNotes: streamVerificationNotes,
                phase: "done",
              }
            : msg
        )
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsLoading(false);
    }
  };

  return (
    <div className="relative flex flex-col h-screen overflow-hidden">
      {/* Header */}
      <header className="relative z-10 flex items-center justify-between px-6 py-3 border-b border-[var(--border)] bg-[var(--surface)]/80 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="relative w-9 h-9 rounded-xl bg-gradient-to-br from-[var(--accent)] to-cyan-600 flex items-center justify-center shadow-lg shadow-accent/20">
            <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <div className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[var(--surface)]" />
          </div>
          <div className="flex flex-col">
            <span className="font-semibold text-[var(--foreground)] text-sm tracking-wide">AI Research Tool</span>
            <span className="text-[10px] text-[var(--muted)] leading-none mt-0.5">Multi-step agentic search</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[10px] text-[var(--muted)] px-2 py-1 rounded-md bg-[var(--surface-light)] border border-[var(--border)] font-mono">
            v0.7 — Phase 7
          </span>
        </div>
      </header>

      {/* Messages area */}
      <main className="relative z-10 flex-1 overflow-y-auto px-4 py-6">
        <div className="max-w-3xl mx-auto">
          <MessageList
            messages={messages}
            isLoading={isLoading}
            onSelectExample={(example) => {
              if (!isLoading) void handleSend(example);
            }}
          />
          <div ref={messagesEndRef} />
        </div>
      </main>

      {/* Input area */}
      <footer className="relative z-10 px-4 py-4 border-t border-[var(--border)] bg-[var(--surface)]/60 backdrop-blur-md">
        <div className="max-w-3xl mx-auto">
          <ChatInput onSend={handleSend} onStop={handleStop} isLoading={isLoading} />
        </div>
      </footer>
    </div>
  );
}

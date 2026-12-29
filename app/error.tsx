"use client";

import { useEffect } from "react";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("AI Research Tool runtime error:", error);
  }, [error]);

  return (
    <main className="min-h-screen bg-black text-zinc-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-zinc-800 bg-zinc-950 p-8 text-center">
        <h1 className="text-xl font-semibold text-white mb-3">
          Something went wrong
        </h1>
        <p className="text-sm text-zinc-400 mb-6">
          An unexpected error occurred while rendering this page. You can retry
          below.
        </p>
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex items-center justify-center rounded-lg bg-white px-4 py-2 text-sm font-medium text-black hover:bg-zinc-200 transition-colors"
        >
          Try again
        </button>
      </div>
    </main>
  );
}

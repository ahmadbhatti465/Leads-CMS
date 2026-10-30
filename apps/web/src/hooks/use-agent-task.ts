"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export type AgentDone = { cached?: boolean; warnings?: string[]; [key: string]: unknown };

/** Starts an AI task via /api/ai/[task] and follows its SSE progress stream. */
export function useAgentTask(task: "research" | "audit" | "social" | "scripts") {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const run = useCallback(
    async (body: Record<string, unknown>): Promise<AgentDone | null> => {
      setRunning(true);
      setProgress([]);
      setError(null);
      abort.current = new AbortController();
      let done: AgentDone | null = null;
      try {
        const res = await fetch(`/api/ai/${task}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: abort.current.signal,
        });
        if (!res.ok || !res.body) {
          const err = await res.json().catch(() => ({ error: `Request failed (${res.status})` }));
          throw new Error(err.error);
        }
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done: finished } = await reader.read();
          if (finished) break;
          buffer += value;
          let idx: number;
          while ((idx = buffer.indexOf("\n\n")) >= 0) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            const event = /^event: (.+)$/m.exec(block)?.[1];
            const data = JSON.parse(/^data: (.+)$/m.exec(block)?.[1] ?? "{}");
            if (event === "progress") setProgress((p) => [...p, data.message]);
            else if (event === "error") throw new Error(data.error);
            else if (event === "done") done = data;
          }
        }
        router.refresh();
        return done;
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          setError(err instanceof Error ? err.message : "AI request failed");
        }
        return null;
      } finally {
        setRunning(false);
      }
    },
    [task, router],
  );

  return { run, running, progress, error, cancel: () => abort.current?.abort() };
}

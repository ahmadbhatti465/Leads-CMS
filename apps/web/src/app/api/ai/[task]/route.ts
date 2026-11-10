import { NextResponse, type NextRequest } from "next/server";
import { AgentsError } from "@/lib/ai/agents-client";
import { runLeadTask, runSchema } from "@/lib/ai/run";
import { isSameOrigin } from "@/lib/http";
import { getUserId } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

const TASKS = ["research", "audit", "social", "scripts"] as const;

/**
 * Runs an AI agent for a lead and streams progress to the browser as Server-Sent Events:
 *   event: progress {message}  →  event: done {...} | event: error {error}
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/ai/[task]">) {
  const { task } = await ctx.params;
  if (!TASKS.includes(task as (typeof TASKS)[number])) return NextResponse.json({ error: "Unknown task" }, { status: 404 });
  if (!isSameOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = runSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });

  const encoder = new TextEncoder();
  // If the browser goes away (tab closed, Cancel), the run keeps going and is saved: the AI work is
  // already paid for. Only the progress messages stop.
  let open = true;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: Record<string, unknown>) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          open = false;
        }
      };
      try {
        await runLeadTask(userId, task as (typeof TASKS)[number], parsed.data, send);
      } catch (err) {
        const message = err instanceof AgentsError ? err.message : "Something went wrong running the AI task.";
        if (!(err instanceof AgentsError)) console.error("[ai]", err);
        send("error", { error: message });
      } finally {
        if (open) {
          open = false;
          try {
            controller.close();
          } catch {
            // already closed by the client
          }
        }
      }
    },
    cancel() {
      open = false;
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", Connection: "keep-alive" },
  });
}

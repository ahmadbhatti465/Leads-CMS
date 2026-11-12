import { NextResponse } from "next/server";
import { z } from "zod";
import { AgentsError } from "@/lib/ai/agents-client";
import { publicMessage } from "@/lib/errors";
import { runLeadTask } from "@/lib/ai/run";
import { integrationRouteWithId } from "@/lib/integration-api";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/integrations/leads/{id}/research — AI website research (uses your AI key; cached 30 days). */
export const POST = integrationRouteWithId(z.object({ force: z.boolean().default(false) }).default({ force: false }), async ({ userId, id, body }) => {
  let done: Record<string, unknown> | null = null;
  try {
    await runLeadTask(userId, "research", { leadId: id, force: body.force, runLighthouse: false, kinds: [], tone: "friendly", language: "en" }, (event, data) => {
      if (event === "done") done = data;
    });
  } catch (err) {
    const status = err instanceof AgentsError ? err.status : 500;
    return NextResponse.json({ error: publicMessage(err, "Research failed", "[integrations]") }, { status: status >= 400 && status < 600 ? status : 500 });
  }
  return NextResponse.json(done ?? {});
});

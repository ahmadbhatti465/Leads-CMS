import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { AgentsError } from "@/lib/ai/agents-client";
import { publicMessage } from "@/lib/errors";
import { runLeadTask } from "@/lib/ai/run";
import { integrationRouteWithId } from "@/lib/integration-api";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

/**
 * POST /api/integrations/leads/{id}/audit — runs the website audit (free checks + Lighthouse;
 * AI summary only if you have a key). Reuses a recent audit unless { "force": true }.
 * Takes ~30–90 s with Lighthouse; set your HTTP node timeout accordingly.
 */
export const POST = integrationRouteWithId(
  z.object({ force: z.boolean().default(false), lighthouse: z.boolean().default(true) }).default({ force: false, lighthouse: true }),
  async ({ userId, id, body }) => {
    const progress: string[] = [];
    let done: Record<string, unknown> | null = null;
    try {
      await runLeadTask(
        userId,
        "audit",
        { leadId: id, force: body.force, runLighthouse: body.lighthouse, kinds: [], tone: "friendly", language: "en" },
        (event, data) => {
          if (event === "progress") progress.push(String(data.message));
          if (event === "done") done = data;
        },
      );
    } catch (err) {
      const status = err instanceof AgentsError ? err.status : 500;
      return NextResponse.json({ error: publicMessage(err, "Audit failed", "[integrations]") }, { status: status >= 400 && status < 600 ? status : 500 });
    }
    const auditId = (done as { auditId?: string } | null)?.auditId;
    const audit = auditId
      ? await prisma.audit.findUnique({ where: { id: auditId }, select: { id: true, url: true, status: true, severity: true, summary: true, hook: true, problems: true, needs: true, fit: true } })
      : null;
    return NextResponse.json({ ...(done ?? {}), progress, audit });
  },
);

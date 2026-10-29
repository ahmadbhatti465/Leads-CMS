import { NextResponse } from "next/server";
import { prisma } from "@leadflow/db";
import { integrationRoute } from "@/lib/integration-api";

export const dynamic = "force-dynamic";

/** GET /api/integrations/ping — checks the token (use it as n8n's "test connection"). */
export const GET = integrationRoute(null, async ({ userId }) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, name: true } });
  return NextResponse.json({ ok: true, app: "LeadFlow", user });
});

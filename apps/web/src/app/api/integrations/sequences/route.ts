import { NextResponse } from "next/server";
import { prisma } from "@leadflow/db";
import { integrationRoute } from "@/lib/integration-api";

export const dynamic = "force-dynamic";

/** GET /api/integrations/sequences — sequences you can add leads to. */
export const GET = integrationRoute(null, async ({ userId }) => {
  const sequences = await prisma.sequence.findMany({
    where: { userId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, isActive: true, _count: { select: { steps: true } } },
  });
  return NextResponse.json({ sequences: sequences.map(({ _count, ...s }) => ({ ...s, steps: _count.steps })) });
});

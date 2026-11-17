import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { exportLeadsCsv } from "@/lib/leads/export";
import { leadListFilter, parseLeadFilters } from "@/lib/leads/query";
import { isSameOrigin } from "@/lib/http";
import { getSettings, getUserId } from "@/lib/session";

function csvResponse(csv: string) {
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leadflow-leads-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

/** GET: export everything matching the leads-list filters in the query string. */
export async function GET(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { timezone } = await getSettings(userId);
  const filters = parseLeadFilters(Object.fromEntries(req.nextUrl.searchParams));
  return csvResponse(await exportLeadsCsv(userId, await leadListFilter(userId, filters, timezone)));
}

/** POST { ids: [...] }: export the selected leads. */
export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = z.object({ ids: z.array(z.string()).min(1).max(50_000) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  return csvResponse(await exportLeadsCsv(userId, { _id: { $in: parsed.data.ids } }));
}

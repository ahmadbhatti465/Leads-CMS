import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@leadflow/db";
import { renderAuditPdf, type AuditPdfData } from "@/lib/audit-pdf";
import { getSettings, getUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";

export const runtime = "nodejs";

/** Downloads the latest completed audit for a lead as a PDF you can attach to your own emails. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/leads/[id]/audit/pdf">) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;

  const lead = await prisma.lead.findFirst({
    where: { id, userId, deletedAt: null },
    include: { audits: { where: { status: "DONE" }, orderBy: { createdAt: "desc" }, take: 1 } },
  });
  const audit = lead?.audits[0];
  if (!lead || !audit) return NextResponse.json({ error: "No completed audit for this lead" }, { status: 404 });

  const settings = await getSettings(userId);
  const scores = (lh: unknown) => ((lh as { scores?: AuditPdfData["mobile"] } | null)?.scores ?? null);
  const pdf = await renderAuditPdf({
    businessName: lead.company ?? lead.name,
    url: audit.url,
    date: formatDate(audit.createdAt, settings.timezone),
    preparedBy: [settings.myName, settings.businessName].filter(Boolean).join(" · "),
    summary: audit.summary,
    problems: (audit.problems ?? []) as AuditPdfData["problems"],
    mobile: scores(audit.lighthouseMobile),
    desktop: scores(audit.lighthouseDesktop),
    bookingLink: settings.bookingLink,
  });

  const slug = (lead.company ?? lead.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "lead";
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="website-audit-${slug}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

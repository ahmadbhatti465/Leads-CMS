import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { publicMessage } from "@/lib/errors";
import { leadSummary } from "@/lib/integrations";
import { integrationRoute } from "@/lib/integration-api";
import { ingestLeads } from "@/lib/leads/ingest";
import { domainOf, normalizeEmail, normalizePhone } from "@/lib/leads/normalize";
import { rescoreLeads } from "@/lib/rescore";
import { SERVICE_KEYS } from "@/lib/services";
import { enrollLeads } from "@/lib/sequences/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const text = z.union([z.string(), z.number()]).transform(String).optional().nullable();
const leadSchema = z
  .object({
    name: text,
    firstName: text,
    company: text,
    email: text,
    phone: text,
    website: text,
    instagram: text,
    facebook: text,
    linkedin: text,
    x: text,
    tiktok: text,
    youtube: text,
    country: text,
    city: text,
    niche: text,
    source: text,
    notes: text,
    problemFound: text,
    custom: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    // Buying signals the source knows about, e.g. ["Hiring: Flutter developer (HN, Oct 2026)"] + ["mobile"].
    intent: z.array(z.string().trim().min(1).max(200)).max(5).optional(),
    needs: z.array(z.enum(SERVICE_KEYS)).max(SERVICE_KEYS.length).optional(),
  })
  .passthrough();

const postSchema = z.object({
  // Accept one lead, or many under "leads".
  leads: z.array(leadSchema).min(1).max(500).optional(),
  lead: leadSchema.optional(),
  onDuplicate: z.enum(["skip", "merge", "create"]).default("merge"),
  stage: z.string().max(60).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  source: z.string().max(100).optional(),
  sequenceId: z.string().optional(),
});

/**
 * POST /api/integrations/leads — add leads (cleaned, validated and de-duplicated like CSV import).
 * Body: { leads: [{ name, company, email, phone, website, instagram, city, country, niche, notes, intent?, needs?, … }],
 *         onDuplicate: "merge" | "skip" | "create", stage: "new", tags: ["osm"], source, sequenceId }
 */
export const POST = integrationRoute(postSchema, async ({ userId, body }) => {
  const leads = body.leads ?? (body.lead ? [body.lead] : []);
  if (!leads.length) return NextResponse.json({ error: "Send 'leads': [...] or 'lead': {...}" }, { status: 400 });

  const result = await ingestLeads(userId, leads as Record<string, unknown>[], {
    onDuplicate: body.onDuplicate,
    stageKey: body.stage,
    tags: body.tags,
    defaultSource: body.source,
  });

  // Source signals are added even to duplicates (a known lead that is now hiring is news).
  for (const r of result.results) {
    const input = leads[r.index];
    if (!r.leadId || !(input?.intent?.length || input?.needs?.length)) continue;
    const lead = await prisma.lead.findUnique({ where: { id: r.leadId }, select: { intentSignals: true, sourceNeeds: true } });
    if (!lead) continue;
    await prisma.lead.update({
      where: { id: r.leadId },
      data: {
        intentSignals: [...new Set([...(input.intent ?? []), ...lead.intentSignals])].slice(0, 10),
        sourceNeeds: [...new Set([...lead.sourceNeeds, ...(input.needs ?? [])])],
      },
    });
  }

  const touched = result.results.filter((r) => r.leadId).map((r) => r.leadId!);
  await rescoreLeads({ leadIds: touched });

  let enrolled: { enrolled: number; skipped: number } | undefined;
  const created = result.results.filter((r) => r.status === "created").map((r) => r.leadId!);
  if (body.sequenceId && created.length) {
    enrolled = await enrollLeads(userId, body.sequenceId, created).catch((e: unknown) => ({ enrolled: 0, skipped: created.length, error: publicMessage(e, "Couldn't enroll", "[integrations]") }));
  }
  return NextResponse.json({ ...result, enrolled });
});

const getSchema = z.object({
  email: z.string().optional(),
  phone: z.string().optional(),
  website: z.string().optional(),
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** GET /api/integrations/leads?email=…|phone=…|website=…|q=… — find leads (e.g. match an email sender). */
export const GET = integrationRoute(getSchema, async ({ userId, body }) => {
  const settings = await prisma.settings.findUnique({ where: { userId }, select: { defaultCountry: true } });
  const or = [
    body.email && normalizeEmail(body.email).value ? { email: normalizeEmail(body.email).value! } : null,
    body.phone && normalizePhone(body.phone, settings?.defaultCountry).value ? { phone: normalizePhone(body.phone, settings?.defaultCountry).value! } : null,
    body.website && domainOf(/^https?:/i.test(body.website) ? body.website : `https://${body.website}`)
      ? { websiteDomain: domainOf(/^https?:/i.test(body.website) ? body.website : `https://${body.website}`)! }
      : null,
    body.q ? { OR: [{ name: { contains: body.q, mode: "insensitive" as const } }, { company: { contains: body.q, mode: "insensitive" as const } }] } : null,
  ].filter(Boolean) as object[];
  if (!or.length) return NextResponse.json({ error: "Pass email, phone, website or q" }, { status: 400 });

  const leads = await prisma.lead.findMany({
    where: { userId, deletedAt: null, OR: or },
    take: body.limit,
    orderBy: { updatedAt: "desc" },
    include: { stage: { select: { key: true, name: true } } },
  });
  return NextResponse.json({ leads: leads.map((l) => ({ ...leadSummary(l), stage: l.stage })) });
});

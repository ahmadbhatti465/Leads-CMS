import type { Metadata } from "next";
import { prisma } from "@leadflow/db";
import { doNotContactMatches } from "@/lib/sequences/engine";
import { getSettings, requireUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";
import { DncManager } from "./dnc-manager";

export const metadata: Metadata = { title: "Do not contact" };

export default async function DncPage() {
  const userId = await requireUserId();
  const [settings, entries, leads] = await Promise.all([
    getSettings(userId),
    prisma.doNotContact.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
    prisma.lead.findMany({ where: { userId, deletedAt: null }, select: { id: true, name: true, email: true, phone: true, websiteDomain: true } }),
  ]);
  const matched = await doNotContactMatches(userId, leads);
  return (
    <DncManager
      entries={entries.map((e) => ({ id: e.id, kind: e.kind, value: e.value, reason: e.reason, added: formatDate(e.createdAt, settings.timezone) }))}
      matchedLeads={leads.filter((l) => matched.has(l.id)).map((l) => ({ id: l.id, name: l.name }))}
    />
  );
}

import "server-only";
import { prisma } from "@leadflow/db";

export function dncKeys(lead: { email?: string | null; phone?: string | null; websiteDomain?: string | null }) {
  const keys: { kind: "EMAIL" | "DOMAIN" | "PHONE"; value: string }[] = [];
  if (lead.email) {
    keys.push({ kind: "EMAIL", value: lead.email.toLowerCase() });
    keys.push({ kind: "DOMAIN", value: lead.email.split("@")[1]?.toLowerCase() ?? "" });
  }
  if (lead.websiteDomain) keys.push({ kind: "DOMAIN", value: lead.websiteDomain.toLowerCase() });
  if (lead.phone) keys.push({ kind: "PHONE", value: lead.phone });
  return keys.filter((k) => k.value);
}

/** Returns the ids of leads that match the do-not-contact list. */
export async function doNotContactMatches(
  userId: string,
  leads: { id: string; email?: string | null; phone?: string | null; websiteDomain?: string | null }[],
) {
  const all = leads.flatMap((l) => dncKeys(l).map((k) => ({ ...k, leadId: l.id })));
  if (!all.length) return new Set<string>();
  const hits = await prisma.doNotContact.findMany({
    where: { userId, OR: all.map(({ kind, value }) => ({ kind, value })) },
    select: { kind: true, value: true },
  });
  const hitKeys = new Set(hits.map((h) => `${h.kind}:${h.value}`));
  return new Set(all.filter((k) => hitKeys.has(`${k.kind}:${k.value}`)).map((k) => k.leadId));
}

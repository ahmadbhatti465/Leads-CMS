"use server";

import { prisma } from "@leadflow/db";
import { emailSendStatus, isDoNotContact } from "@/lib/outreach";
import { getSettings, requireUserId } from "@/lib/session";

/** Everything the composer needs at open time: recipient, send counter, DNC flag, signature & footer. */
export async function composerInfo(leadId: string) {
  const userId = await requireUserId();
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, userId, deletedAt: null },
    select: { id: true, name: true, email: true, phone: true, websiteDomain: true, socials: { select: { platform: true, url: true } } },
  });
  if (!lead) return null;
  const [status, dnc, settings] = await Promise.all([emailSendStatus(userId), isDoNotContact(userId, lead), getSettings(userId)]);
  return {
    email: lead.email,
    name: lead.name,
    socials: lead.socials,
    dnc,
    sentToday: status.sentToday,
    limit: status.limit,
    signature: settings.signature,
    optOutEnabled: settings.optOutFooterEnabled,
    optOutText: settings.optOutFooterText,
  };
}

import "server-only";
import { prisma } from "@leadflow/db";
import { doNotContactMatches } from "@/lib/sequences/engine";
import { todayRange } from "@/lib/sequences/schedule";
import { loadSettings } from "@/lib/settings";

/** How many emails the user marked as sent today (their timezone) vs their soft limit. */
export async function emailSendStatus(userId: string) {
  const settings = await loadSettings(userId);
  const { start, end } = todayRange(new Date(), settings.timezone);
  const sentToday = await prisma.interaction.count({
    where: { lead: { userId }, type: "EMAIL", direction: "OUT", occurredAt: { gte: start, lt: end } },
  });
  return { sentToday, limit: settings.dailyEmailLimit };
}

export async function isDoNotContact(userId: string, lead: { id: string; email: string | null; phone: string | null; websiteDomain: string | null }) {
  return (await doNotContactMatches(userId, [lead])).has(lead.id);
}

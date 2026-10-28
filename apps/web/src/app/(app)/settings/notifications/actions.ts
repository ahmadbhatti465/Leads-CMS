"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { buildDigest } from "@/lib/digest";
import { NOTIFICATION_TYPES, notify, sendPushToUser, sendTelegram } from "@/lib/notify";
import { getSettings, requireUserId } from "@/lib/session";

const telegramSchema = z.object({
  token: z.union([z.literal(""), z.string().trim().regex(/^\d+:[\w-]{30,}$/, "That doesn't look like a bot token (123456:ABC…)")]),
  chatId: z.string().trim().regex(/^-?\d{3,20}$/, "Chat ID is a number, e.g. 123456789"),
});

/** Saves the Telegram bot token (encrypted) and chat ID, then sends a test message. */
export async function saveTelegram(input: z.input<typeof telegramSchema>): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = telegramSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const settings = await getSettings(userId);
  const token = parsed.data.token || (settings.telegramTokenEnc ? decryptSecret(settings.telegramTokenEnc) : "");
  if (!token) return fail("Paste your bot token from @BotFather");

  const error = await sendTelegram(token, parsed.data.chatId, "✅ <b>LeadFlow connected.</b> You'll get follow-up alerts and your morning digest here.");
  if (error) return fail(error);
  await prisma.settings.update({
    where: { userId },
    data: { telegramTokenEnc: encryptSecret(token), telegramChatId: parsed.data.chatId },
  });
  revalidatePath("/settings/notifications");
  return { ok: true, message: "Telegram connected — check your phone for the test message" };
}

export async function removeTelegram(): Promise<ActionResult> {
  const userId = await requireUserId();
  await prisma.settings.update({ where: { userId }, data: { telegramTokenEnc: null, telegramChatId: null } });
  revalidatePath("/settings/notifications");
  return { ok: true, message: "Telegram disconnected" };
}

const digestSchema = z.object({ enabled: z.boolean(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm") });

export async function saveDigest(input: z.input<typeof digestSchema>): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = digestSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  await prisma.settings.update({ where: { userId }, data: { digestEnabled: parsed.data.enabled, digestTime: parsed.data.time } });
  revalidatePath("/settings/notifications");
  return { ok: true, message: parsed.data.enabled ? `Digest scheduled daily at ${parsed.data.time}` : "Digest turned off" };
}

export async function sendDigestNow(): Promise<ActionResult> {
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  await notify(userId, { type: "digest", ...(await buildDigest(userId, settings.timezone)), link: "/" });
  return { ok: true, message: "Digest sent to your enabled channels" };
}

const prefsSchema = z.array(
  z.object({ type: z.enum(Object.keys(NOTIFICATION_TYPES) as [string, ...string[]]), inApp: z.boolean(), push: z.boolean(), telegram: z.boolean() }),
);

export async function savePreferences(input: z.input<typeof prefsSchema>): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = prefsSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  await prisma.$transaction(
    parsed.data.map(({ type, ...channels }) =>
      prisma.notificationPreference.upsert({
        where: { userId_type: { userId, type } },
        update: channels,
        create: { userId, type, ...channels },
      }),
    ),
  );
  revalidatePath("/settings/notifications");
  return { ok: true, message: "Preferences saved" };
}

export async function sendTestPush(): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!process.env.VAPID_PUBLIC_KEY) return fail("VAPID keys aren't set in .env — see README → Notifications.");
  const sent = await sendPushToUser(userId, { title: "LeadFlow test", body: "Push notifications are working 🎉", link: "/" });
  return sent ? { ok: true, message: `Sent to ${sent} device${sent === 1 ? "" : "s"}` } : fail("No browser is subscribed yet. Click “Enable on this device” first.");
}

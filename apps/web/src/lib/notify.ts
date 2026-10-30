import "server-only";
import webpush from "web-push";
import { prisma } from "@leadflow/db";
import { decryptSecret } from "@/lib/crypto";
import { inQuietHours } from "@/lib/sequences/schedule";
import { loadSettings } from "@/lib/settings";

/** Notification types and their default channels. */
export const NOTIFICATION_TYPES = {
  followup_due: { label: "Follow-up due", push: true, telegram: true },
  overdue: { label: "Overdue tasks", push: true, telegram: true },
  draft_ready: { label: "AI draft ready", push: false, telegram: false },
  reply: { label: "Reply classified", push: true, telegram: false },
  meeting: { label: "Meeting reminder", push: true, telegram: true },
  digest: { label: "Morning digest", push: false, telegram: true },
  budget: { label: "AI budget warning", push: true, telegram: true },
  hot_lead: { label: "Hot lead found (automatic audit)", push: true, telegram: false },
  system: { label: "System", push: false, telegram: false },
} as const;
export type NotificationType = keyof typeof NOTIFICATION_TYPES;

export type NotifyInput = { type: NotificationType; title: string; body?: string; link?: string };

let vapidReady: boolean | null = null;
function ensureVapid(): boolean {
  if (vapidReady !== null) return vapidReady;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  vapidReady = !!(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
  if (vapidReady) webpush.setVapidDetails(VAPID_SUBJECT || "mailto:admin@localhost", VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
  return vapidReady;
}

function absoluteLink(link?: string) {
  if (!link) return process.env.APP_URL ?? "";
  return link.startsWith("http") ? link : `${(process.env.APP_URL ?? "").replace(/\/$/, "")}${link}`;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Sends a Telegram message via the free Bot API. Returns an error message or null. */
export async function sendTelegram(token: string, chatId: string, html: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as { description?: string };
    if (res.status === 401) return "Telegram rejected the bot token.";
    if (res.status === 400 && body.description?.includes("chat not found")) return "Chat not found — send /start to your bot first, then check the chat ID.";
    return body.description ?? `Telegram error ${res.status}`;
  } catch {
    return "Couldn't reach Telegram.";
  }
}

export async function sendPushToUser(userId: string, payload: { title: string; body?: string; link?: string }) {
  if (!ensureVapid()) return 0;
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: payload.title, body: payload.body ?? "", url: absoluteLink(payload.link) }),
          { TTL: 60 * 60 * 12 },
        );
        sent++;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        // Subscription expired or revoked by the browser.
        if (status === 404 || status === 410) await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
      }
    }),
  );
  return sent;
}

/**
 * Creates an in-app notification and, depending on the user's preferences and quiet hours,
 * also sends Web Push and Telegram. Never throws — notifications are best-effort.
 */
export async function notify(userId: string, input: NotifyInput) {
  try {
    const [settings, pref] = await Promise.all([
      loadSettings(userId),
      prisma.notificationPreference.findUnique({ where: { userId_type: { userId, type: input.type } } }),
    ]);
    const defaults = NOTIFICATION_TYPES[input.type];
    const channels = { inApp: pref?.inApp ?? true, push: pref?.push ?? defaults.push, telegram: pref?.telegram ?? defaults.telegram };

    if (channels.inApp) {
      await prisma.notification.create({ data: { userId, type: input.type, title: input.title, body: input.body, link: input.link } });
    }
    // Digests are scheduled at a time the user picked, so quiet hours don't apply to them.
    const quiet = input.type !== "digest" && inQuietHours(new Date(), settings.timezone, settings.quietStart, settings.quietEnd);
    if (quiet) return;

    if (channels.push) await sendPushToUser(userId, input);
    if (channels.telegram && settings.telegramTokenEnc && settings.telegramChatId) {
      const link = input.link ? `\n<a href="${escapeHtml(absoluteLink(input.link))}">Open in LeadFlow</a>` : "";
      await sendTelegram(
        decryptSecret(settings.telegramTokenEnc),
        settings.telegramChatId,
        `<b>${escapeHtml(input.title)}</b>${input.body ? `\n${escapeHtml(input.body)}` : ""}${link}`,
      );
    }
  } catch (err) {
    console.error("[notify] failed", err);
  }
}

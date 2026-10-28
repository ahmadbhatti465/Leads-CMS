import type { Metadata } from "next";
import { prisma } from "@leadflow/db";
import { NOTIFICATION_TYPES } from "@/lib/notify";
import { getSettings, requireUserId } from "@/lib/session";
import { NotificationSettings } from "./notification-settings";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationSettingsPage() {
  const userId = await requireUserId();
  const [settings, prefs, devices] = await Promise.all([
    getSettings(userId),
    prisma.notificationPreference.findMany({ where: { userId } }),
    prisma.pushSubscription.count({ where: { userId } }),
  ]);
  return (
    <NotificationSettings
      vapidPublicKey={process.env.VAPID_PUBLIC_KEY ?? null}
      pushDevices={devices}
      telegram={{ connected: !!settings.telegramTokenEnc && !!settings.telegramChatId, chatId: settings.telegramChatId ?? "" }}
      digest={{ enabled: settings.digestEnabled, time: settings.digestTime }}
      quietHours={settings.quietStart && settings.quietEnd ? `${settings.quietStart}–${settings.quietEnd}` : null}
      prefs={Object.entries(NOTIFICATION_TYPES).map(([type, d]) => {
        const p = prefs.find((x) => x.type === type);
        return { type, label: d.label, inApp: p?.inApp ?? true, push: p?.push ?? d.push, telegram: p?.telegram ?? d.telegram };
      })}
    />
  );
}

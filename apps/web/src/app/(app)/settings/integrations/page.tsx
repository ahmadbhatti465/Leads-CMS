import type { Metadata } from "next";
import { WEBHOOK_EVENTS } from "@/lib/integrations";
import { getSettings, requireUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";
import { IntegrationsSettings } from "./integrations-settings";
import { YoutubeKeyCard } from "./youtube-key";

export const metadata: Metadata = { title: "Integrations" };

export default async function IntegrationsPage() {
  const userId = await requireUserId();
  const s = await getSettings(userId);
  const appUrl = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return (
    <div className="grid gap-6">
      <IntegrationsSettings
        token={s.integrationTokenLast4 ? { last4: s.integrationTokenLast4, usedAt: s.integrationTokenUsedAt ? formatDate(s.integrationTokenUsedAt, s.timezone, true) : null } : null}
        webhook={{ url: s.webhookUrl ?? "", events: s.webhookEvents, hasSecret: !!s.webhookSecretEnc }}
        events={Object.entries(WEBHOOK_EVENTS).map(([key, description]) => ({ key, description }))}
        apiBase={`${appUrl}/api/integrations`}
        n8nUrl={process.env.N8N_URL ?? "http://localhost:5678"}
      />
      <YoutubeKeyCard last4={s.youtubeApiKeyLast4} />
    </div>
  );
}

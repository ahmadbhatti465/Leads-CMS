import type { Metadata } from "next";
import { prisma } from "@leadflow/db";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  const [failed, retrying] = await Promise.all([
    prisma.webhookDelivery.findMany({ where: { userId, status: "FAILED" }, orderBy: { updatedAt: "desc" }, take: 5 }),
    prisma.webhookDelivery.count({ where: { userId, status: "PENDING", attempts: { gt: 0 } } }),
  ]);
  return (
    <div className="grid gap-6">
      <IntegrationsSettings
        token={s.integrationTokenLast4 ? { last4: s.integrationTokenLast4, usedAt: s.integrationTokenUsedAt ? formatDate(s.integrationTokenUsedAt, s.timezone, true) : null } : null}
        webhook={{ url: s.webhookUrl ?? "", events: s.webhookEvents, hasSecret: !!s.webhookSecretEnc }}
        events={Object.entries(WEBHOOK_EVENTS).map(([key, description]) => ({ key, description }))}
        apiBase={`${appUrl}/api/integrations`}
        n8nUrl={process.env.N8N_URL ?? "http://localhost:5678"}
      />
      {(failed.length > 0 || retrying > 0) && (
        <Card>
          <CardHeader>
            <CardTitle>Webhook delivery problems</CardTitle>
            <CardDescription>
              Failed events are retried for about 8 hours (1 min, 5 min, 30 min, 2 h, 6 h).
              {retrying > 0 && ` ${retrying} event${retrying === 1 ? " is" : "s are"} waiting for a retry.`}
            </CardDescription>
          </CardHeader>
          {failed.length > 0 && (
            <CardContent>
              <p className="mb-2 text-sm text-muted-foreground">Gave up on these (kept for 7 days):</p>
              <ul className="grid gap-1 text-sm">
                {failed.map((d) => (
                  <li key={d.id}>
                    <span className="font-medium">{d.event}</span> · {formatDate(d.updatedAt, s.timezone, true)} ·{" "}
                    <span className="text-destructive">{d.lastError ?? "failed"}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          )}
        </Card>
      )}
      <YoutubeKeyCard last4={s.youtubeApiKeyLast4} />
    </div>
  );
}

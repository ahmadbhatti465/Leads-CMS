import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { Card, CardContent } from "@/components/ui/card";
import { AUTOMATIONS, settingsFor } from "@/lib/automations/definitions";
import { n8nBaseUrl, type AutomationState } from "@/lib/automations/run";
import { getSettings, requireUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";
import { AutomationCard, type AutomationView } from "./automation-card";

export const metadata: Metadata = { title: "Automations" };

export default async function AutomationsPage() {
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  const state = (settings.automations ?? {}) as Record<string, AutomationState>;

  const views: AutomationView[] = await Promise.all(
    AUTOMATIONS.map(async (a) => {
      const s = state[a.id];
      const tag = await prisma.tag.findFirst({ where: { userId, name: a.tag }, select: { id: true } });
      const since = s?.lastRunAt ? new Date(s.lastRunAt) : null;
      const leadsSince =
        tag && since
          ? await prisma.lead.count({ where: { userId, deletedAt: null, createdAt: { gte: since }, tags: { some: { tagId: tag.id } } } })
          : null;
      return {
        id: a.id,
        workflow: a.workflow,
        title: a.title,
        description: a.description,
        tag: a.tag,
        tagHref: tag ? `/leads?tag=${tag.id}` : null,
        settings: settingsFor(a.id, s?.settings),
        lastRun: since ? formatDate(since, settings.timezone, true) : null,
        leadsSince,
      };
    }),
  );

  return (
    <>
      <PageHeader
        title="Automations"
        description="Find new leads with your n8n workflows. Pick the settings, click Run now, and the leads arrive in Leads a few minutes later (duplicates are skipped)."
      />
      {!settings.webhookSecretEnc && (
        <Card className="mb-4 border-warning">
          <CardContent className="flex items-start gap-3 py-4 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            <p>
              Create the webhook signing secret in{" "}
              <Link href="/settings/integrations" className="underline">
                Settings → Integrations
              </Link>{" "}
              and give it to n8n as <code>LEADFLOW_WEBHOOK_SECRET</code>: n8n uses it to check that a run really came from LeadFlow.
            </p>
          </CardContent>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {views.map((v) => (
          <AutomationCard key={v.id} view={v} />
        ))}
      </div>
      <p className="mt-6 text-xs text-muted-foreground">
        Runs go to n8n at {n8nBaseUrl()} (<code>N8N_URL</code>). Each finder&apos;s workflow must be imported and active in n8n. Email replies
        (workflow 03) don&apos;t need a button: n8n watches your inbox continuously once that workflow is active.
      </p>
    </>
  );
}

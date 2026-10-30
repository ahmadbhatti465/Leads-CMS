import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { SimpleBars } from "@/components/charts/charts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getSettings, requireUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";

export const metadata: Metadata = { title: "AI usage" };

const usd = (v: number) => `$${v.toFixed(v < 1 ? 4 : 2)}`;
const AGENT_LABEL: Record<string, string> = {
  research: "Research",
  audit: "Audit summary",
  social: "Social audit",
  script_writer: "Script writer",
  followup: "Follow-up drafts",
  reply_classifier: "Reply classifier",
};

export default async function AiUsagePage() {
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  const [month, byAgent, byModel, daily, recent, failed] = await Promise.all([
    prisma.aiUsageLog.aggregate({
      where: { userId, createdAt: { gte: monthStart } },
      _sum: { costUsd: true, inputTokens: true, outputTokens: true },
      _count: true,
    }),
    prisma.aiUsageLog.groupBy({ by: ["agent"], where: { userId, createdAt: { gte: monthStart } }, _sum: { costUsd: true }, _count: true }),
    prisma.aiUsageLog.groupBy({
      by: ["provider", "model"],
      where: { userId, createdAt: { gte: monthStart } },
      _sum: { costUsd: true, inputTokens: true, outputTokens: true },
      _count: true,
    }),
    prisma.$queryRaw<{ day: string; cost: number }[]>`
      SELECT to_char(date_trunc('day', "createdAt"), 'DD Mon') AS day, SUM("costUsd")::float AS cost
      FROM "AiUsageLog" WHERE "userId" = ${userId} AND "createdAt" >= ${monthStart}
      GROUP BY date_trunc('day', "createdAt"), 1 ORDER BY date_trunc('day', "createdAt")`,
    prisma.aiUsageLog.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30, include: { lead: { select: { id: true, name: true } } } }),
    prisma.aiUsageLog.count({ where: { userId, ok: false, createdAt: { gte: monthStart } } }),
  ]);

  const spent = Number(month._sum.costUsd ?? 0);
  const budget = settings.monthlyBudgetUsd ? Number(settings.monthlyBudgetUsd) : null;
  const over = budget != null && spent >= budget;

  return (
    <>
      <PageHeader
        title="AI usage"
        description="Estimated cost of your own API keys this month. Prices are estimates — check your provider's billing page for exact numbers."
      />
      <div className="grid gap-6">
        {over && (
          <p className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertTriangle className="size-4" /> You&apos;ve passed your monthly budget. AI features still work — this is a soft limit.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">This month</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{usd(spent)}</p>
            <p className="text-xs text-muted-foreground">
              {budget != null ? `of ${usd(budget)} budget` : <Link href="/settings/ai" className="underline">Set a budget</Link>}
            </p>
            {budget != null && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className={over ? "h-full bg-destructive" : "h-full bg-primary"} style={{ width: `${Math.min(100, (spent / budget) * 100)}%` }} />
              </div>
            )}
          </div>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">AI calls</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{month._count}</p>
            <p className="text-xs text-muted-foreground">{failed} failed (fell back or errored)</p>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">Input tokens</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{(month._sum.inputTokens ?? 0).toLocaleString()}</p>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">Output tokens</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{(month._sum.outputTokens ?? 0).toLocaleString()}</p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Daily cost</CardTitle>
            </CardHeader>
            <CardContent>
              {daily.length ? (
                <SimpleBars name="Cost" data={daily.map((d) => ({ label: d.day, value: Math.round(d.cost * 10000) / 10000 }))} format={(v) => `$${v.toFixed(2)}`} />
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">No AI calls this month.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>By agent</CardTitle>
              <CardDescription>Route expensive agents to cheaper models in Settings → AI providers.</CardDescription>
            </CardHeader>
            <CardContent>
              <table className="w-full text-sm">
                <tbody className="divide-y">
                  {byAgent
                    .sort((a, b) => Number(b._sum.costUsd ?? 0) - Number(a._sum.costUsd ?? 0))
                    .map((a) => (
                      <tr key={a.agent}>
                        <td className="py-1.5">{AGENT_LABEL[a.agent] ?? a.agent}</td>
                        <td className="py-1.5 text-right text-muted-foreground tabular-nums">{a._count} calls</td>
                        <td className="py-1.5 text-right font-medium tabular-nums">{usd(Number(a._sum.costUsd ?? 0))}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {byAgent.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
              {byModel.length > 0 && (
                <>
                  <p className="mt-4 mb-1 text-xs font-medium text-muted-foreground">By model</p>
                  <table className="w-full text-sm">
                    <tbody className="divide-y">
                      {byModel.map((m) => (
                        <tr key={`${m.provider}-${m.model}`}>
                          <td className="py-1.5">
                            {m.model} <span className="text-xs text-muted-foreground">({m.provider.toLowerCase()})</span>
                          </td>
                          <td className="py-1.5 text-right text-muted-foreground tabular-nums">
                            {((m._sum.inputTokens ?? 0) + (m._sum.outputTokens ?? 0)).toLocaleString()} tok
                          </td>
                          <td className="py-1.5 text-right font-medium tabular-nums">{usd(Number(m._sum.costUsd ?? 0))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Recent calls</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="pb-2 font-medium">When</th>
                  <th className="pb-2 font-medium">Agent</th>
                  <th className="pb-2 font-medium">Lead</th>
                  <th className="pb-2 font-medium">Model</th>
                  <th className="pb-2 text-right font-medium">Tokens</th>
                  <th className="pb-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {recent.map((r) => (
                  <tr key={r.id}>
                    <td className="py-1.5 whitespace-nowrap text-muted-foreground">{formatDate(r.createdAt, settings.timezone, true)}</td>
                    <td className="py-1.5">{AGENT_LABEL[r.agent] ?? r.agent}</td>
                    <td className="py-1.5">{r.lead ? <Link href={`/leads/${r.lead.id}`} className="hover:underline">{r.lead.name}</Link> : "—"}</td>
                    <td className="py-1.5">
                      {r.model} {!r.ok && <Badge variant="destructive" title={r.error ?? ""}>failed</Badge>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{(r.inputTokens + r.outputTokens).toLocaleString()}</td>
                    <td className="py-1.5 text-right tabular-nums">{usd(Number(r.costUsd))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {recent.length === 0 && <p className="py-4 text-sm text-muted-foreground">No AI calls yet. Add a key in Settings → AI providers to get started.</p>}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { SimpleBars, StackedBars } from "@/components/charts/charts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { groupStats, weekKey, weekRange, type GroupStat, type Touch } from "@/lib/analytics";
import { requireUserId } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Analytics" };

const RANGES = { "30": "30 days", "90": "90 days", "365": "12 months", all: "All time" } as const;
type Range = keyof typeof RANGES;
const DAY = 86_400_000;
const CHANNEL_LABEL: Record<string, string> = { EMAIL: "Email", DM: "DM", CALL: "Call", LOOM: "Loom" };
const pct = (v: number) => `${Math.round(v * 100)}%`;
const money = (v: number) => `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const weekLabel = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function StatTile({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function StatsTable({ title, rows, nameOf, empty }: { title: string; rows: GroupStat[]; nameOf: (k: string) => string; empty: string }) {
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="pb-2 font-medium">Name</th>
                  <th className="pb-2 text-right font-medium">Touches</th>
                  <th className="pb-2 text-right font-medium">Leads</th>
                  <th className="pb-2 text-right font-medium">Reply rate</th>
                  <th className="pb-2 text-right font-medium">Positive</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.slice(0, 12).map((r) => (
                  <tr key={r.key}>
                    <td className="max-w-56 truncate py-1.5">{nameOf(r.key)}</td>
                    <td className="py-1.5 text-right tabular-nums">{r.sent}</td>
                    <td className="py-1.5 text-right tabular-nums">{r.leads}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      {pct(r.replyRate)} <span className="text-xs text-muted-foreground">({r.replied})</span>
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{pct(r.positiveRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{empty}</p>
        )}
      </CardContent>
    </Card>
  );
}

export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  const userId = await requireUserId();
  const sp = await searchParams;
  const range: Range = typeof sp.range === "string" && sp.range in RANGES ? (sp.range as Range) : "90";
  const now = new Date();
  const since = range === "all" ? new Date(0) : new Date(now.getTime() - Number(range) * DAY);

  const [stages, newLeads, interactions, templates, steps, wonLeads, aiByMonth] = await Promise.all([
    prisma.pipelineStage.findMany({
      where: { userId },
      orderBy: { order: "asc" },
      select: { name: true, isWon: true, _count: { select: { leads: { where: { deletedAt: null } } } } },
    }),
    prisma.lead.findMany({ where: { userId, deletedAt: null, createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.interaction.findMany({
      where: { lead: { userId, deletedAt: null }, occurredAt: { gte: since }, direction: { in: ["IN", "OUT"] } },
      select: { leadId: true, direction: true, type: true, occurredAt: true, classification: true, templateId: true, sequenceStepId: true, variant: true, lead: { select: { niche: true } } },
    }),
    prisma.template.findMany({ where: { userId }, select: { id: true, name: true } }),
    prisma.sequenceStep.findMany({ where: { sequence: { userId } }, select: { id: true, order: true, sequence: { select: { id: true, name: true } } } }),
    prisma.lead.findMany({ where: { userId, deletedAt: null, stage: { isWon: true } }, select: { dealValue: true, updatedAt: true } }),
    prisma.$queryRaw<{ month: string; cost: number }[]>`
      SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month, SUM("costUsd")::float AS cost
      FROM "AiUsageLog" WHERE "userId" = ${userId} AND "createdAt" >= now() - interval '6 months'
      GROUP BY 1 ORDER BY 1`,
  ]);

  const stepById = new Map(steps.map((s) => [s.id, s]));
  const touches: Touch[] = interactions.map((i) => ({
    leadId: i.leadId,
    direction: i.direction as Touch["direction"],
    type: i.type,
    occurredAt: i.occurredAt,
    classification: i.classification,
    templateId: i.templateId,
    sequenceId: i.sequenceStepId ? stepById.get(i.sequenceStepId)?.sequence.id ?? null : null,
    variant: i.sequenceStepId && i.variant ? `${i.sequenceStepId}:${i.variant}` : null,
    niche: i.lead.niche,
  }));
  const outbound = touches.filter((t) => t.direction === "OUT" && CHANNEL_LABEL[t.type]);
  const overall = groupStats(touches, () => "all")[0];
  const byChannel = groupStats(touches, (t) => t.type);
  const byTemplate = groupStats(touches, (t) => t.templateId);
  const bySequence = groupStats(touches, (t) => t.sequenceId);
  const byNiche = groupStats(touches, (t) => t.niche ?? "No niche");
  const byVariant = groupStats(touches, (t) => t.variant);

  const templateName = new Map(templates.map((t) => [t.id, t.name]));
  const sequenceName = new Map(steps.map((s) => [s.sequence.id, s.sequence.name]));
  const variantName = (k: string) => {
    const [stepId, v] = k.split(":");
    const s = stepById.get(stepId);
    return s ? `${s.sequence.name} · step ${s.order + 1} · ${v}` : k;
  };

  // Weekly series (cap the "all time" view at the last 26 weeks to keep bars readable).
  const firstData = Math.min(...newLeads.map((l) => l.createdAt.getTime()), ...outbound.map((t) => t.occurredAt.getTime()), now.getTime());
  const weeksFrom = new Date(Math.max(since.getTime(), now.getTime() - 26 * 7 * DAY, range === "all" ? firstData : 0));
  const weeks = weekRange(weeksFrom, now);
  const leadsPerWeek = weeks.map((w) => ({ label: weekLabel(w), value: newLeads.filter((l) => weekKey(l.createdAt) === w).length }));
  const touchesPerWeek = weeks.map((w) => {
    const row: Record<string, string | number> = { label: weekLabel(w) };
    for (const c of Object.keys(CHANNEL_LABEL)) row[c] = outbound.filter((t) => t.type === c && weekKey(t.occurredAt) === w).length;
    return row;
  });
  const revenue = wonLeads.reduce((s, l) => s + Number(l.dealValue ?? 0), 0);
  const aiMonths = aiByMonth.map((m) => ({ label: m.month, value: Math.round(m.cost * 100) / 100 }));

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Built from what you log. Reply rate = contacted leads who wrote back after your first touch."
        actions={
          <div className="flex rounded-lg border p-0.5 text-sm">
            {(Object.keys(RANGES) as Range[]).map((r) => (
              <Link
                key={r}
                href={`/analytics?range=${r}`}
                className={cn("rounded-md px-3 py-1", r === range ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {RANGES[r]}
              </Link>
            ))}
          </div>
        }
      />
      <div className="grid gap-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatTile label="Leads added" value={newLeads.length} sub={RANGES[range]} />
          <StatTile label="Touches sent" value={outbound.length} sub={`${overall?.leads ?? 0} leads contacted`} />
          <StatTile label="Reply rate" value={pct(overall?.replyRate ?? 0)} sub={`${overall?.replied ?? 0} replied`} />
          <StatTile label="Positive reply rate" value={pct(overall?.positiveRate ?? 0)} sub="interested or meeting" />
          <StatTile label="Won revenue" value={money(revenue)} sub={`${wonLeads.length} won deal${wonLeads.length === 1 ? "" : "s"}`} />
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Pipeline</CardTitle>
              <CardDescription>Leads in each stage right now</CardDescription>
            </CardHeader>
            <CardContent>
              <SimpleBars horizontal name="Leads" data={stages.map((s) => ({ label: s.name, value: s._count.leads }))} height={Math.max(160, stages.length * 30)} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Leads added per week</CardTitle>
            </CardHeader>
            <CardContent>
              <SimpleBars name="Leads added" data={leadsPerWeek} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Touches per week by channel</CardTitle>
            </CardHeader>
            <CardContent>
              <StackedBars data={touchesPerWeek} series={Object.entries(CHANNEL_LABEL).map(([key, label]) => ({ key, label }))} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>AI cost per month</CardTitle>
              <CardDescription>
                Estimated from token usage · <Link href="/ai-usage" className="underline">details</Link>
              </CardDescription>
            </CardHeader>
            <CardContent>
              {aiMonths.length ? (
                <SimpleBars name="Cost" data={aiMonths} format={(v) => `$${v.toFixed(2)}`} />
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">No AI usage yet.</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <StatsTable title="By channel" rows={byChannel} nameOf={(k) => CHANNEL_LABEL[k] ?? k} empty="No touches logged in this period." />
          <StatsTable title="By niche" rows={byNiche} nameOf={(k) => k} empty="No touches logged in this period." />
          <StatsTable title="By template" rows={byTemplate} nameOf={(k) => templateName.get(k) ?? "Deleted template"} empty="Send emails from sequences to compare templates." />
          <StatsTable title="By sequence" rows={bySequence} nameOf={(k) => sequenceName.get(k) ?? "Deleted sequence"} empty="No sequence steps sent yet." />
          <StatsTable title="A/B variants (sequence steps)" rows={byVariant.sort((a, b) => a.key.localeCompare(b.key))} nameOf={variantName} empty="Add a B template to a sequence step to start an A/B test." />
        </div>
      </div>
    </>
  );
}

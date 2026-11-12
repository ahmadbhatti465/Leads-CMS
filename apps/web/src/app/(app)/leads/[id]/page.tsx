import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, ExternalLink, Globe, Mail, MessageCircle, Pencil, Phone } from "lucide-react";
import { prisma } from "@leadflow/db";
import { AuditPanel, type AuditView } from "@/components/ai/audit-panel";
import { SocialPanel, type SocialAuditView, type SocialProfile } from "@/components/ai/social-panel";
import { ResearchCard, type Research } from "@/components/ai/research-card";
import { ScriptsPanel, type ScriptView } from "@/components/ai/scripts-panel";
import { CopyButton } from "@/components/copy-button";
import { ScoreBadge } from "@/components/leads/badges";
import { DeleteLeadButton, FollowUpEditor, StageSelect, TagEditor } from "@/components/leads/profile-controls";
import { QuickLogBar } from "@/components/leads/quick-log";
import { AddToSequence } from "@/components/outreach/add-to-sequence";
import { EnrollmentControls } from "@/components/outreach/enrollment-controls";
import { SocialIcon, socialMeta } from "@/components/leads/social-icon";
import { Timeline, type TimelineItem } from "@/components/leads/timeline";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSettings, getUserId, requireUserId } from "@/lib/session";
import { daysFromNow, formatDate, relativeTime, toDateInput } from "@/lib/time";
import { offeredNeeds, type Fit, type ServiceNeed } from "@/lib/services";
import { latestPerPlatform, siteSocialIssues, type SocialIssue, type SocialMetrics, type SocialPlatformKey } from "@/lib/social";
import { safeHref } from "@/lib/safe-href";

const LEAD_TABS = ["overview", "timeline", "scripts", "audit", "social", "tasks"];

export async function generateMetadata({ params }: PageProps<"/leads/[id]">): Promise<Metadata> {
  const { id } = await params;
  const userId = await getUserId();
  const lead = userId ? await prisma.lead.findFirst({ where: { id, userId }, select: { name: true } }) : null;
  return { title: lead?.name ?? "Lead" };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right">{children}</span>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{children}</p>;
}

export default async function LeadPage({ params, searchParams }: PageProps<"/leads/[id]">) {
  const { id } = await params;
  const tabParam = (await searchParams).tab;
  const tab = typeof tabParam === "string" && LEAD_TABS.includes(tabParam) ? tabParam : "overview";
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  const tz = settings.timezone;

  const lead = await prisma.lead.findFirst({
    where: { id, userId, deletedAt: null },
    include: {
      stage: true,
      socials: { orderBy: { platform: "asc" } },
      tags: { include: { tag: true } },
      interactions: { orderBy: { occurredAt: "desc" }, take: 300 },
      scripts: { orderBy: [{ kind: "asc" }, { version: "desc" }] },
      audits: { orderBy: { createdAt: "desc" }, take: 1 },
      socialAudits: { orderBy: { createdAt: "desc" }, take: 30 },
      tasks: { where: { status: { in: ["OPEN", "SNOOZED"] } }, orderBy: { dueAt: "asc" } },
      meetings: { where: { startsAt: { gte: daysFromNow(-1) } }, orderBy: { startsAt: "asc" } },
      enrollments: { where: { status: { in: ["ACTIVE", "PAUSED"] } }, include: { sequence: { select: { name: true } } } },
    },
  });
  if (!lead) notFound();

  const [stages, allTags, customFields, templates, keyCount, sequences] = await Promise.all([
    prisma.pipelineStage.findMany({ where: { userId }, orderBy: { order: "asc" }, select: { id: true, name: true, color: true } }),
    prisma.tag.findMany({ where: { userId }, orderBy: { name: "asc" }, select: { id: true, name: true, color: true } }),
    prisma.customField.findMany({ where: { userId }, orderBy: { label: "asc" } }),
    prisma.template.findMany({ where: { userId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, kind: true } }),
    prisma.apiKey.count({ where: { userId } }),
    prisma.sequence.findMany({ where: { userId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);

  const scripts: ScriptView[] = lead.scripts.map((s) => {
    const content = (s.content ?? {}) as { subjects?: string[]; body?: string; data?: Record<string, unknown> };
    return {
      id: s.id,
      kind: s.kind,
      version: s.version,
      sequence: s.sequence,
      title: s.title,
      tone: s.tone,
      language: s.language,
      subjects: content.subjects ?? [],
      body: content.body ?? "",
      data: content.data ?? {},
      provider: s.provider,
      model: s.model,
      usedAt: s.usedAt?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
    };
  });
  const a = lead.audits[0];
  const audit: AuditView | null = a
    ? {
        id: a.id,
        url: a.url,
        status: a.status,
        depth: a.depth,
        createdAt: a.createdAt.toISOString(),
        createdLabel: formatDate(a.createdAt, tz, true),
        problems: (a.problems ?? []) as AuditView["problems"],
        summary: a.summary,
        hook: a.hook,
        severity: a.severity,
        error: a.error,
        mobile: a.lighthouseMobile as AuditView["mobile"],
        desktop: a.lighthouseDesktop as AuditView["desktop"],
        raw: a.raw as AuditView["raw"],
        needs: offeredNeeds(a.needs as ServiceNeed[] | null, settings.offeredServices),
        fit: a.fit as Fit | null,
      }
    : null;

  // Social tab: saved profiles + any the website links to, and the newest audit of each.
  const siteRaw = a?.status === "DONE" ? (a.raw as Record<string, unknown> | null) : null;
  const onSite = ((siteRaw?.page as { socials_on_site?: Record<string, string> } | undefined)?.socials_on_site ?? {}) as Record<string, string>;
  const socialProfiles: SocialProfile[] = [
    ...lead.socials.map((s) => ({ platform: s.platform as SocialPlatformKey, url: s.url, fromSite: false })),
    ...Object.entries(onSite)
      .map(([name, url]) => ({ platform: name.toUpperCase() as SocialPlatformKey, url, fromSite: true }))
      .filter((p) => !lead.socials.some((s) => s.platform === p.platform)),
  ];
  const socialAudits: SocialAuditView[] = latestPerPlatform(lead.socialAudits).map((s) => ({
    id: s.id,
    platform: s.platform as SocialPlatformKey,
    url: s.url,
    source: s.source,
    metrics: s.metrics as SocialMetrics,
    issues: s.issues as SocialIssue[],
    score: s.score,
    summary: s.summary,
    hook: s.hook,
    createdLabel: formatDate(s.createdAt, tz, true),
  }));

  const timeline: TimelineItem[] = lead.interactions.map((i) => ({
    id: i.id,
    type: i.type,
    direction: i.direction,
    platform: i.platform,
    subject: i.subject,
    body: i.body,
    outcome: i.outcome,
    url: i.url,
    classification: i.classification,
    occurredAt: i.occurredAt.toISOString(),
    meta: (i.meta ?? {}) as Record<string, unknown>,
  }));
  const custom = (lead.customValues ?? {}) as Record<string, unknown>;
  const waNumber = lead.phone?.replace(/\D/g, "");

  return (
    <div className="grid gap-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{lead.name}</h1>
            <ScoreBadge score={lead.score} reason={lead.scoreReason} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {[lead.company !== lead.name ? lead.company : null, lead.niche, [lead.city, lead.country].filter(Boolean).join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {lead.scoreReason && <p className="mt-1 text-xs text-muted-foreground">Score: {lead.scoreReason}</p>}
          {lead.intentSignals.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {lead.intentSignals.map((sig) => (
                <span key={sig} className="rounded bg-success/10 px-1.5 py-px text-xs text-success" title="Buying signal from the lead source">
                  {sig}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StageSelect leadId={lead.id} stageId={lead.stageId} stages={stages} />
          <Button variant="outline" size="sm" asChild>
            <Link href={`/leads/${lead.id}/edit`}>
              <Pencil /> Edit
            </Link>
          </Button>
          <DeleteLeadButton leadId={lead.id} />
        </div>
      </div>

      <QuickLogBar leadId={lead.id} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* Main tabs */}
        <Tabs defaultValue={tab} className="min-w-0">
          <TabsList>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="timeline">Timeline ({timeline.length})</TabsTrigger>
            <TabsTrigger value="scripts">Scripts{scripts.length ? ` (${scripts.length})` : ""}</TabsTrigger>
            <TabsTrigger value="audit">Audit</TabsTrigger>
            <TabsTrigger value="social">Social</TabsTrigger>
            <TabsTrigger value="tasks">Tasks{lead.tasks.length ? ` (${lead.tasks.length})` : ""}</TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="grid gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Problem found</CardTitle>
              </CardHeader>
              <CardContent>
                {lead.problemFound ? (
                  <p className="text-sm whitespace-pre-wrap">{lead.problemFound}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Nothing yet. Add it via{" "}
                    <Link className="text-primary hover:underline" href={`/leads/${lead.id}/edit`}>
                      Edit
                    </Link>{" "}
                    or run a website audit.
                  </p>
                )}
              </CardContent>
            </Card>
            <ResearchCard
              leadId={lead.id}
              hasWebsite={!!lead.website}
              research={(lead.research ?? null) as Research | null}
              researchedAt={lead.researchedAt ? formatDate(lead.researchedAt, tz) : null}
            />
            {lead.meetings.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Upcoming meetings</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-2">
                  {lead.meetings.map((m) => (
                    <div key={m.id} className="flex items-center gap-2 text-sm">
                      <CalendarClock className="size-4 text-muted-foreground" />
                      <span className="font-medium">{formatDate(m.startsAt, tz, true)}</span>
                      <span className="text-muted-foreground">({relativeTime(m.startsAt)})</span>
                      {safeHref(m.location) ? (
                        <a href={safeHref(m.location)!} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                          Join
                        </a>
                      ) : (
                        m.location && <span className="text-muted-foreground">{m.location}</span>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
            {lead.notes && (
              <Card>
                <CardHeader>
                  <CardTitle>Notes</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm whitespace-pre-wrap">{lead.notes}</p>
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader>
                <CardTitle>Recent activity</CardTitle>
              </CardHeader>
              <CardContent>
                <Timeline items={timeline.slice(0, 5)} timezone={tz} compact />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="timeline">
            <Card>
              <CardContent>
                <Timeline items={timeline} timezone={tz} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="scripts">
            <ScriptsPanel
              leadId={lead.id}
              scripts={scripts}
              templates={templates}
              socials={lead.socials.map((x) => ({ platform: x.platform, url: x.url }))}
              hasAiKey={keyCount > 0}
            />
          </TabsContent>

          <TabsContent value="audit">
            <AuditPanel leadId={lead.id} hasWebsite={!!lead.website} audit={audit} />
          </TabsContent>

          <TabsContent value="social">
            <SocialPanel
              leadId={lead.id}
              profiles={socialProfiles}
              audits={socialAudits}
              siteIssues={siteSocialIssues(siteRaw, lead.socials)}
              websiteAudited={!!siteRaw}
              hasYoutubeKey={!!settings.youtubeApiKeyEnc}
            />
          </TabsContent>

          <TabsContent value="tasks">
            {lead.tasks.length ? (
              <Card>
                <CardContent className="divide-y">
                  {lead.tasks.map((t) => (
                    <div key={t.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span>{t.title}</span>
                      <span className={new Date(t.dueAt) < new Date() ? "text-destructive" : "text-muted-foreground"}>
                        {formatDate(t.dueAt, tz)}
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : (
              <Empty>No open tasks. Sequence steps and reminders will show up here.</Empty>
            )}
          </TabsContent>
        </Tabs>

        {/* Sidebar */}
        <div className="grid content-start gap-4">
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Contact</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              {lead.email && (
                <div className="flex items-center gap-2 text-sm">
                  <Mail className="size-4 shrink-0 text-muted-foreground" />
                  <a href={`mailto:${lead.email}`} className="min-w-0 flex-1 truncate hover:underline">
                    {lead.email}
                  </a>
                  <CopyButton text={lead.email} size="icon-sm" variant="ghost" label="Copy email" toastLabel="Email copied" />
                </div>
              )}
              {lead.phone && (
                <div className="flex items-center gap-2 text-sm">
                  <Phone className="size-4 shrink-0 text-muted-foreground" />
                  <a href={`tel:${lead.phone}`} className="min-w-0 flex-1 truncate hover:underline">
                    {lead.phone}
                  </a>
                  {waNumber && (
                    <Button size="icon-sm" variant="ghost" asChild aria-label="Open WhatsApp chat">
                      <a href={`https://wa.me/${waNumber}`} target="_blank" rel="noreferrer">
                        <MessageCircle />
                      </a>
                    </Button>
                  )}
                  <CopyButton text={lead.phone} size="icon-sm" variant="ghost" label="Copy phone" toastLabel="Phone copied" />
                </div>
              )}
              {lead.website && (
                <div className="flex items-center gap-2 text-sm">
                  <Globe className="size-4 shrink-0 text-muted-foreground" />
                  <a href={lead.website} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                    {lead.websiteDomain ?? lead.website}
                  </a>
                  <ExternalLink className="size-3.5 text-muted-foreground" />
                </div>
              )}
              {lead.socials.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {lead.socials.map((s) => (
                    <a
                      key={s.id}
                      href={safeHref(s.url) ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                      title={`${socialMeta(s.platform).label}: ${s.url}`}
                      className="inline-flex items-center gap-1.5 rounded-md border py-0.5 pr-2 pl-0.5 text-xs hover:bg-accent"
                    >
                      <SocialIcon platform={s.platform} className="size-5" />
                      {socialMeta(s.platform).label}
                    </a>
                  ))}
                </div>
              )}
              {!lead.email && !lead.phone && !lead.website && lead.socials.length === 0 && (
                <p className="text-sm text-muted-foreground">No contact details.</p>
              )}
            </CardContent>
          </Card>

          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Follow-up</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              <FollowUpEditor
                key={lead.nextFollowUpAt?.toISOString() ?? "none"}
                leadId={lead.id}
                value={lead.nextFollowUpAt ? toDateInput(lead.nextFollowUpAt, tz) : ""}
              />
              {lead.enrollments.map((e) => (
                <EnrollmentControls
                  key={e.id}
                  enrollment={{ id: e.id, sequenceId: e.sequenceId, name: e.sequence.name, status: e.status, reason: e.pausedReason }}
                />
              ))}
              {lead.enrollments.length === 0 && <p className="text-xs text-muted-foreground">Not in a sequence.</p>}
              <AddToSequence leadIds={[lead.id]} sequences={sequences.filter((s) => !lead.enrollments.some((e) => e.sequenceId === s.id))} />
            </CardContent>
          </Card>

          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Tags</CardTitle>
            </CardHeader>
            <CardContent>
              <TagEditor
                key={lead.tags.map((t) => t.tagId).join()}
                leadId={lead.id}
                selected={lead.tags.map((t) => ({ id: t.tag.id, name: t.tag.name, color: t.tag.color }))}
                all={allTags}
              />
            </CardContent>
          </Card>

          <Card className="gap-1">
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent className="divide-y">
              <Row label="Source">{lead.source ?? "—"}</Row>
              <Row label="Deal value">{lead.dealValue ? `$${Number(lead.dealValue).toLocaleString()}` : "—"}</Row>
              <Row label="Last contacted">{lead.lastContactedAt ? relativeTime(lead.lastContactedAt) : "Never"}</Row>
              <Row label="Added">{formatDate(lead.createdAt, tz)}</Row>
              {customFields.map((f) => (
                <Row key={f.key} label={f.label}>
                  {custom[f.key] != null && custom[f.key] !== "" ? String(custom[f.key]) : "—"}
                </Row>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

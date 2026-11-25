import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, ExternalLink, Globe, Mail, MessageCircle, Pencil, Phone } from "lucide-react";
import { col, withId } from "@leadflow/db";
import { CopyButton } from "@/components/copy-button";
import { DeleteLeadButton, FollowUpEditor, StageSelect, TagEditor } from "@/components/leads/profile-controls";
import { DoNotContactWarning, QuickLogBar } from "@/components/leads/quick-log";
import { SocialIcon, socialMeta } from "@/components/leads/social-icon";
import { Timeline, type TimelineItem } from "@/components/leads/timeline";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { doNotContactMatches } from "@/lib/dnc";
import { getSettings, getUserId, requireUserId } from "@/lib/session";
import { daysFromNow, formatDate, relativeTime, toDateInput } from "@/lib/time";
import { safeHref } from "@/lib/safe-href";

const LEAD_TABS = ["overview", "timeline"];

export async function generateMetadata({ params }: PageProps<"/leads/[id]">): Promise<Metadata> {
  const { id } = await params;
  const userId = await getUserId();
  const lead = userId ? await col.leads().findOne({ _id: id, userId }, { projection: { name: 1 } }) : null;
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

export default async function LeadPage({ params, searchParams }: PageProps<"/leads/[id]">) {
  const { id } = await params;
  const tabParam = (await searchParams).tab;
  const tab = typeof tabParam === "string" && LEAD_TABS.includes(tabParam) ? tabParam : "overview";
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  const tz = settings.timezone;

  const doc = await col.leads().findOne({ _id: id, userId, deletedAt: null });
  if (!doc) notFound();

  const [socials, links, interactions, meetings, stageDocs, tagDocs, customFields, dncHits] = await Promise.all([
    col.socials().find({ leadId: id }).sort({ platform: 1 }).toArray(),
    col.leadTags().find({ leadId: id }).toArray(),
    col.interactions().find({ leadId: id }).sort({ occurredAt: -1 }).limit(300).toArray(),
    col.meetings().find({ leadId: id, startsAt: { $gte: daysFromNow(-1) } }).sort({ startsAt: 1 }).toArray(),
    col.stages().find({ userId }).sort({ order: 1 }).toArray(),
    col.tags().find({ userId }).sort({ name: 1 }).toArray(),
    col.customFields().find({ userId }).sort({ label: 1 }).toArray(),
    doNotContactMatches(userId, [{ id, email: doc.email, phone: doc.phone, websiteDomain: doc.websiteDomain }]),
  ]);
  const doNotContact = dncHits.has(id);
  const stages = stageDocs.map((s) => ({ id: s._id, name: s.name, color: s.color }));
  const allTags = tagDocs.map((t) => ({ id: t._id, name: t.name, color: t.color }));
  const lead = {
    ...withId(doc),
    stage: stages.find((s) => s.id === doc.stageId) ?? null,
    socials: socials.map(withId),
    tags: links.flatMap((l) => {
      const tag = allTags.find((t) => t.id === l.tagId);
      return tag ? [{ tagId: l.tagId, tag }] : [];
    }),
    interactions: interactions.map(withId),
    meetings: meetings.map(withId),
  };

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
          <h1 className="text-2xl font-semibold tracking-tight">{lead.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {[lead.company !== lead.name ? lead.company : null, lead.niche, [lead.city, lead.country].filter(Boolean).join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </p>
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

      {doNotContact && <DoNotContactWarning />}
      <QuickLogBar leadId={lead.id} doNotContact={doNotContact} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* Main tabs */}
        <Tabs defaultValue={tab} className="min-w-0">
          <TabsList>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="timeline">Timeline ({timeline.length})</TabsTrigger>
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
                    </Link>
                    .
                  </p>
                )}
              </CardContent>
            </Card>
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
              {safeHref(lead.website) && (
                <div className="flex items-center gap-2 text-sm">
                  <Globe className="size-4 shrink-0 text-muted-foreground" />
                  <a href={safeHref(lead.website)!} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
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

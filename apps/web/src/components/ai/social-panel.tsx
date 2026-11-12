"use client";

import { useState } from "react";
import { ExternalLink, ImagePlus, RefreshCw, ScanSearch, X } from "lucide-react";
import { toast } from "sonner";
import { CopyButton } from "@/components/copy-button";
import { SocialIcon } from "@/components/leads/social-icon";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useAgentTask } from "@/hooks/use-agent-task";
import { PLATFORM_LABEL, SOCIAL_PLATFORMS, type SocialIssue, type SocialMetrics, type SocialPlatformKey } from "@/lib/social";
import { cn } from "@/lib/utils";
import { AiBadge, ProgressLog } from "./ai-ui";
import { safeHref } from "@/lib/safe-href";

export type SocialAuditView = {
  id: string;
  platform: SocialPlatformKey;
  url: string | null;
  source: string;
  metrics: SocialMetrics;
  issues: SocialIssue[];
  score: number;
  summary: string | null;
  hook: string | null;
  createdLabel: string;
};
export type SocialProfile = { platform: SocialPlatformKey; url: string | null; fromSite: boolean };

const IMPACT_STYLE = {
  high: "bg-destructive/10 text-destructive",
  medium: "bg-warning/20 text-amber-700 dark:text-warning",
  low: "bg-muted text-muted-foreground",
};
const SOURCE_LABEL: Record<string, string> = {
  assisted: "read from what you pasted (AI)",
  manual: "from numbers you typed",
  youtube_api: "YouTube Data API",
  youtube_rss: "YouTube public feed",
};
const MAX_SIDE = 1600;

function scoreColor(score: number) {
  return score >= 75 ? "text-success" : score >= 50 ? "text-amber-600 dark:text-warning" : "text-destructive";
}

/** Shrinks a screenshot before upload: fewer bytes and fewer AI image tokens. */
async function toDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

function IssueList({ issues }: { issues: SocialIssue[] }) {
  return (
    <ol className="grid gap-2">
      {issues.map((p, i) => (
        <li key={`${p.title}-${i}`} className="text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{p.title}</span>
            <span className={cn("rounded px-1.5 py-px text-[10px] font-semibold uppercase", IMPACT_STYLE[p.impact])}>{p.impact}</span>
          </div>
          {p.detail && <p className="text-muted-foreground">{p.detail}</p>}
          {p.fix && (
            <p className="text-xs">
              <span className="font-medium">Fix:</span> {p.fix}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

function Metrics({ m }: { m: SocialMetrics }) {
  const yesNo = (v: boolean | null | undefined) => (v == null ? null : v ? "yes" : "no");
  const items: [string, string | number | null | undefined][] = [
    ["Followers", m.followers?.toLocaleString()],
    ["Last post", m.last_post_date],
    ["Posts (30 days)", m.posts_last_30_days],
    ["Avg likes", m.avg_likes],
    ["Avg views", m.avg_views?.toLocaleString()],
    ["Website link", yesNo(m.has_link_in_bio)],
    ["Contact button", yesNo(m.has_contact_button)],
  ];
  const shown = items.filter(([, v]) => v != null && v !== "");
  if (!shown.length) return null;
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {shown.map(([k, v]) => (
        <div key={k} className="flex gap-1">
          <dt className="text-muted-foreground">{k}:</dt>
          <dd className="font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

type Tri = "" | "yes" | "no";
const triValue = (v: Tri) => (v === "" ? undefined : v === "yes");

function AuditForm({ leadId, profile, hasYoutubeKey, onDone }: { leadId: string; profile: SocialProfile; hasYoutubeKey: boolean; onDone: () => void }) {
  const task = useAgentTask("social");
  const [url, setUrl] = useState(profile.url ?? "");
  const [text, setText] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [followers, setFollowers] = useState("");
  const [lastPost, setLastPost] = useState("");
  const [recent, setRecent] = useState("");
  const [link, setLink] = useState<Tri>("");
  const [contact, setContact] = useState<Tri>("");
  const [complete, setComplete] = useState<Tri>("");
  const youtube = profile.platform === "YOUTUBE";
  const usesAi = !!(text.trim() || image);

  async function addImage(file: File | null | undefined) {
    if (!file?.type.startsWith("image/")) return;
    try {
      setImage(await toDataUrl(file));
    } catch {
      toast.error("Couldn't read that image");
    }
  }

  async function submit(fetchOnly = false) {
    const num = (v: string) => (v.trim() === "" ? undefined : Math.max(0, Math.round(Number(v))));
    const manual = Object.fromEntries(
      Object.entries({
        followers: num(followers),
        posts_last_30_days: num(recent),
        last_post_date: lastPost || undefined,
        has_link_in_bio: triValue(link),
        has_contact_button: triValue(contact),
        profile_complete: triValue(complete),
      }).filter(([, v]) => v !== undefined && !Number.isNaN(v)),
    );
    const social = {
      platform: profile.platform,
      url: url.trim() || undefined,
      ...(fetchOnly ? {} : { text: text.trim() || undefined, image: image ?? undefined, manual: Object.keys(manual).length ? manual : undefined }),
    };
    const done = await task.run({ leadId, social });
    if (done) {
      toast.success(`${PLATFORM_LABEL[profile.platform]} audited`);
      for (const w of done.warnings ?? []) toast.info(w);
      onDone();
    }
  }

  return (
    <div className="grid gap-3 rounded-lg border bg-muted/20 p-3">
      <div className="grid gap-1.5">
        <Label htmlFor={`url-${profile.platform}`}>Profile link</Label>
        <div className="flex gap-2">
          <Input id={`url-${profile.platform}`} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          {safeHref(url) && (
            <Button variant="outline" size="sm" asChild>
              <a href={safeHref(url)!} target="_blank" rel="noreferrer">
                Open <ExternalLink />
              </a>
            </Button>
          )}
        </div>
      </div>

      {youtube && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button size="sm" variant="secondary" disabled={task.running || !url} onClick={() => submit(true)}>
            <ScanSearch /> Fetch channel stats (free)
          </Button>
          <span className="text-xs text-muted-foreground">
            {hasYoutubeKey ? "Uses your YouTube API key." : "No YouTube key: only /channel/UC… links work (Settings → Integrations)."}
          </span>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Open the profile yourself, then paste its text (Ctrl+A, Ctrl+C) and/or a screenshot. AI reads it and finds issues. Or just type the numbers you see.
        That&apos;s free.
      </p>
      <div className="grid gap-1.5">
        <Label htmlFor={`text-${profile.platform}`}>Profile text or screenshot</Label>
        <Textarea
          id={`text-${profile.platform}`}
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"));
            if (file) {
              e.preventDefault();
              void addImage(file);
            }
          }}
          placeholder="Paste the profile's text here, or paste a screenshot (Ctrl+V)…"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" asChild>
            <label className="cursor-pointer">
              <ImagePlus /> {image ? "Replace screenshot" : "Add screenshot"}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void addImage(e.target.files?.[0])} />
            </label>
          </Button>
          {image && (
            <span className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- local data URL preview */}
              <img src={image} alt="Screenshot preview" className="h-12 rounded border" />
              <Button size="icon-sm" variant="ghost" aria-label="Remove screenshot" onClick={() => setImage(null)}>
                <X />
              </Button>
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor={`f-${profile.platform}`}>Followers</Label>
          <Input id={`f-${profile.platform}`} type="number" min={0} value={followers} onChange={(e) => setFollowers(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`d-${profile.platform}`}>Last post date</Label>
          <Input id={`d-${profile.platform}`} type="date" value={lastPost} onChange={(e) => setLastPost(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`r-${profile.platform}`}>Posts in last 30 days</Label>
          <Input id={`r-${profile.platform}`} type="number" min={0} value={recent} onChange={(e) => setRecent(e.target.value)} />
        </div>
        {(
          [
            ["Website link on profile", link, setLink],
            ["Contact / book button", contact, setContact],
            ["Profile complete", complete, setComplete],
          ] as const
        ).map(([label, value, set]) => (
          <div key={label} className="grid gap-1.5">
            <Label>{label}</Label>
            <NativeSelect aria-label={label} value={value} onChange={(e) => set(e.target.value as Tri)}>
              <option value="">Not sure</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </NativeSelect>
          </div>
        ))}
      </div>

      <div className="flex justify-end">
        <Button size="sm" disabled={task.running} onClick={() => submit()}>
          <ScanSearch /> Audit profile {usesAi && <AiBadge className="bg-primary-foreground/20 text-primary-foreground" />}
        </Button>
      </div>
      <ProgressLog {...task} />
    </div>
  );
}

function PlatformCard({ leadId, profile, audit, hasYoutubeKey }: { leadId: string; profile: SocialProfile; audit: SocialAuditView | undefined; hasYoutubeKey: boolean }) {
  const [open, setOpen] = useState(!audit);
  const url = audit?.url ?? profile.url;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SocialIcon platform={profile.platform} /> {PLATFORM_LABEL[profile.platform]}
          {audit && <span className={cn("text-sm font-semibold", scoreColor(audit.score))}>{audit.score}/100</span>}
        </CardTitle>
        <CardDescription className="truncate">
          {url ? (
            <a href={safeHref(url) ?? undefined} target="_blank" rel="noreferrer" className="hover:underline">
              {url}
            </a>
          ) : (
            "No link saved"
          )}
          {profile.fromSite && " · found on their website"}
          {audit && ` · ${audit.createdLabel} · ${SOURCE_LABEL[audit.source] ?? audit.source}`}
        </CardDescription>
        <CardAction>
          <Button size="sm" variant={open ? "ghost" : "outline"} onClick={() => setOpen((o) => !o)}>
            {open ? <X /> : audit ? <RefreshCw /> : <ScanSearch />} {open ? "Close" : audit ? "Re-audit" : "Audit"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        {audit && (
          <>
            {audit.hook && (
              <div className="flex items-start justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
                <div>
                  <p className="text-xs font-medium text-primary uppercase">Outreach hook</p>
                  <p className="mt-1 text-sm">{audit.hook}</p>
                </div>
                <CopyButton text={audit.hook} size="icon-sm" variant="ghost" label="Copy hook" />
              </div>
            )}
            {audit.summary && <p className="text-sm">{audit.summary}</p>}
            <Metrics m={audit.metrics} />
            {audit.issues.length ? <IssueList issues={audit.issues} /> : <p className="text-sm text-muted-foreground">No issues found.</p>}
          </>
        )}
        {open && <AuditForm leadId={leadId} profile={profile} hasYoutubeKey={hasYoutubeKey} onDone={() => setOpen(false)} />}
      </CardContent>
    </Card>
  );
}

export function SocialPanel({
  leadId,
  profiles,
  audits,
  siteIssues,
  websiteAudited,
  hasYoutubeKey,
}: {
  leadId: string;
  profiles: SocialProfile[];
  audits: SocialAuditView[];
  siteIssues: SocialIssue[];
  websiteAudited: boolean;
  hasYoutubeKey: boolean;
}) {
  const [extra, setExtra] = useState<SocialProfile[]>([]);
  const shown = [...profiles, ...extra];
  const missing = SOCIAL_PLATFORMS.filter((p) => p !== "OTHER" && !shown.some((s) => s.platform === p));
  const overall = audits.length ? Math.round(audits.reduce((s, a) => s + a.score, 0) / audits.length) : null;

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Social media audit {overall != null && <span className={cn("text-sm font-semibold", scoreColor(overall))}>{overall}/100</span>}
          </CardTitle>
          <CardDescription>
            LeadFlow never logs into or scrapes social sites. YouTube is read from official data. For other platforms you open the profile and paste
            what you see, and AI turns it into issues and an outreach hook.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2">
          <p className="text-xs font-medium text-muted-foreground uppercase">From their website (free)</p>
          {!websiteAudited ? (
            <p className="text-sm text-muted-foreground">Run the website audit to check which profiles the site links to and whether they work.</p>
          ) : siteIssues.length ? (
            <IssueList issues={siteIssues} />
          ) : (
            <p className="text-sm text-muted-foreground">The website links its social profiles properly.</p>
          )}
        </CardContent>
      </Card>

      {shown.map((p) => (
        <PlatformCard key={p.platform} leadId={leadId} profile={p} audit={audits.find((a) => a.platform === p.platform)} hasYoutubeKey={hasYoutubeKey} />
      ))}

      {missing.length > 0 && (
        <div className="flex items-center gap-2">
          <NativeSelect
            aria-label="Audit another platform"
            value=""
            onChange={(e) => e.target.value && setExtra((x) => [...x, { platform: e.target.value as SocialPlatformKey, url: null, fromSite: false }])}
            className="max-w-60"
          >
            <option value="">+ Audit another platform…</option>
            {missing.map((p) => (
              <option key={p} value={p}>
                {PLATFORM_LABEL[p]}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
    </div>
  );
}

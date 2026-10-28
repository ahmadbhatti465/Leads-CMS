"use client";

import { useState } from "react";
import { AlertTriangle, ChevronDown, FileDown, Gauge, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { CopyButton } from "@/components/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useAgentTask } from "@/hooks/use-agent-task";
import { cn } from "@/lib/utils";
import { AiBadge, ProgressLog } from "./ai-ui";

type Scores = Partial<Record<"performance" | "seo" | "accessibility" | "best-practices", number | null>>;
type Lighthouse = {
  scores: Scores;
  metrics: Record<string, { value: number | null; display: string | null }>;
  opportunities: { id: string; title: string; display: string | null }[];
} | null;

export type AuditView = {
  id: string;
  url: string;
  status: "PENDING" | "RUNNING" | "DONE" | "FAILED";
  createdAt: string;
  createdLabel: string;
  problems: { title: string; detail: string; impact: "high" | "medium" | "low"; category: string; fix: string }[];
  summary: string | null;
  hook: string | null;
  severity: number | null;
  error: string | null;
  mobile: Lighthouse;
  desktop: Lighthouse;
  raw: Record<string, unknown> | null;
};

const IMPACT_STYLE = {
  high: "bg-destructive/10 text-destructive",
  medium: "bg-warning/20 text-amber-700 dark:text-warning",
  low: "bg-muted text-muted-foreground",
};

function ScoreRing({ label, score }: { label: string; score: number | null | undefined }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const value = score ?? 0;
  const color = score == null ? "var(--muted-foreground)" : score >= 90 ? "#0cce6b" : score >= 50 ? "#ffa400" : "#ff4e42";
  return (
    <div className="flex flex-col items-center gap-1">
      <svg viewBox="0 0 56 56" className="size-14" role="img" aria-label={`${label}: ${score ?? "n/a"}`}>
        <circle cx="28" cy="28" r={r} fill="none" stroke="currentColor" strokeWidth="5" className="text-muted" />
        <circle
          cx="28"
          cy="28"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - value / 100)}
          transform="rotate(-90 28 28)"
        />
        <text x="28" y="33" textAnchor="middle" className="fill-foreground text-[15px] font-semibold">
          {score ?? "–"}
        </text>
      </svg>
      <span className="text-center text-[11px] leading-tight text-muted-foreground">{label}</span>
    </div>
  );
}

function Section({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg border">
      <button className="flex w-full items-center justify-between p-3 text-left text-sm font-medium" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {title} <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="border-t p-3 text-sm">{children}</div>}
    </div>
  );
}

function Check({ ok, label, detail }: { ok: boolean | null | undefined; label: string; detail?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-1">
      <span className={cn("mt-1 size-2 shrink-0 rounded-full", ok == null ? "bg-muted-foreground/40" : ok ? "bg-success" : "bg-destructive")} />
      <div>
        <span>{label}</span>
        {detail && <span className="ml-1 text-muted-foreground">{detail}</span>}
      </div>
    </div>
  );
}

function RawChecks({ raw }: { raw: Record<string, unknown> }) {
  const page = (raw.page ?? {}) as Record<string, unknown>;
  const https = (raw.https ?? {}) as Record<string, unknown>;
  const files = (raw.files ?? {}) as Record<string, unknown>;
  const links = (raw.links ?? {}) as { checked?: number; broken?: { url: string; status: unknown }[] };
  const images = (raw.images ?? {}) as { large?: { url: string; kb: number }[] };
  const socials = (raw.socials ?? {}) as Record<string, { url: string; resolves: boolean | null }>;
  return (
    <div className="grid gap-2">
      <Section title="On-page SEO">
        <Check ok={!!page.title} label="Title" detail={page.title ? `“${page.title}” (${page.title_length} chars)` : "missing"} />
        <Check ok={!!page.meta_description} label="Meta description" detail={page.meta_description ? `${page.meta_description_length} chars` : "missing"} />
        <Check ok={Array.isArray(page.h1) && page.h1.length === 1} label="H1" detail={Array.isArray(page.h1) ? (page.h1.length ? page.h1.join(" | ") : "missing") : ""} />
        <Check ok={!page.heading_levels_skipped} label="Heading order" detail={page.heading_levels_skipped ? "levels skipped" : ""} />
        <Check ok={!!page.canonical} label="Canonical tag" />
        <Check ok={!page.noindex} label="Indexable" detail={page.noindex ? "noindex set!" : ""} />
        <Check ok={!!page.has_schema} label="Schema markup" detail={Array.isArray(page.schema_types) && page.schema_types.length ? (page.schema_types as string[]).join(", ") : ""} />
        <Check ok={!!page.open_graph_complete} label="Open Graph (link previews)" />
        <Check ok={Number(page.images_missing_alt ?? 0) === 0} label="Image alt text" detail={`${page.images_missing_alt ?? 0} of ${page.images_total ?? 0} missing`} />
        <Check ok={Number(page.word_count ?? 0) >= 250} label="Content" detail={`~${page.word_count ?? 0} words`} />
      </Section>
      <Section title="Technical">
        <Check ok={!!https.https} label="HTTPS" />
        <Check ok={https.http_redirects_to_https as boolean | null} label="HTTP → HTTPS redirect" />
        <Check ok={!!page.mobile_viewport} label="Mobile viewport" />
        <Check ok={!!files.robots_txt} label="robots.txt" detail={files.robots_blocks_all ? "blocks all crawlers!" : ""} />
        <Check ok={!!files.sitemap} label="Sitemap" detail={(files.sitemap as string) ?? "not found"} />
        <Check ok={!!page.favicon} label="Favicon" />
      </Section>
      <Section title={`Links (${links.broken?.length ?? 0} broken of ${links.checked ?? 0} checked)`}>
        {links.broken?.length ? (
          <ul className="grid gap-1">
            {links.broken.map((l) => (
              <li key={l.url} className="truncate">
                <span className="mr-2 text-destructive">{String(l.status)}</span>
                <a href={l.url} target="_blank" rel="noreferrer" className="hover:underline">
                  {l.url}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No broken links found.</p>
        )}
      </Section>
      <Section title={`Images (${images.large?.length ?? 0} over 300 KB)`}>
        {images.large?.length ? (
          <ul className="grid gap-1">
            {images.large.map((i) => (
              <li key={i.url} className="truncate">
                <span className="mr-2 font-medium">{i.kb} KB</span>
                {i.url}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No oversized images found in the sample.</p>
        )}
      </Section>
      <Section title="Social profiles">
        {Object.keys(socials).length ? (
          Object.entries(socials).map(([name, s]) => (
            <Check
              key={name}
              ok={s.resolves}
              label={name}
              detail={
                <a href={s.url} target="_blank" rel="noreferrer" className="hover:underline">
                  {s.resolves == null ? "(site blocks automated checks)" : s.url}
                </a>
              }
            />
          ))
        ) : (
          <p className="text-muted-foreground">No social links found.</p>
        )}
      </Section>
    </div>
  );
}

export function AuditPanel({ leadId, hasWebsite, audit }: { leadId: string; hasWebsite: boolean; audit: AuditView | null }) {
  const task = useAgentTask("audit");
  const [lighthouse, setLighthouse] = useState(true);

  async function run(force: boolean) {
    const done = await task.run({ leadId, force, runLighthouse: lighthouse });
    if (done?.cached) toast.info("Showing the audit from the last 7 days. Use Re-run to audit again.");
    else if (done) toast.success("Audit complete");
  }

  const controls = (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <Switch checked={lighthouse} onCheckedChange={setLighthouse} aria-label="Include Lighthouse" /> Lighthouse speed test (~1 min)
      </label>
      <Button size="sm" disabled={task.running || !hasWebsite} onClick={() => run(!!audit)}>
        {audit ? <RefreshCw /> : <Gauge />} {audit ? "Re-run audit" : "Audit website"} <AiBadge className="bg-primary-foreground/20 text-primary-foreground" />
      </Button>
    </div>
  );

  if (!audit || audit.status === "PENDING") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Website audit</CardTitle>
          <CardDescription>
            {hasWebsite
              ? "Checks SEO basics, speed (local Lighthouse), mobile, HTTPS, broken links, images and social links. The checks are free; AI only writes the plain-English summary."
              : "Add a website to this lead to audit it."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {controls}
          <ProgressLog {...task} />
        </CardContent>
      </Card>
    );
  }

  const m = audit.mobile?.scores ?? {};
  const d = audit.desktop?.scores ?? {};

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Website audit</CardTitle>
          <CardDescription>
            {audit.url} · {audit.createdLabel}
            {audit.severity != null && <> · opportunity score {audit.severity}/100</>}
          </CardDescription>
          {audit.status === "DONE" && (
            <CardAction>
              <Button size="sm" variant="outline" asChild>
                <a href={`/api/leads/${leadId}/audit/pdf`} target="_blank" rel="noreferrer">
                  <FileDown /> PDF
                </a>
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="grid gap-4">
          {controls}
          <ProgressLog {...task} />
          {audit.status === "RUNNING" && !task.running && (
            <p className="text-sm text-muted-foreground">An audit is still running or was interrupted. Re-run it if nothing changes.</p>
          )}
          {audit.error && (
            <p className="flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="size-4" /> {audit.error}
            </p>
          )}
          {(audit.mobile || audit.desktop) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                ["Mobile", m],
                ["Desktop", d],
              ].map(([label, s]) => (
                <div key={label as string}>
                  <p className="mb-2 text-xs font-medium text-muted-foreground uppercase">{label as string}</p>
                  <div className="flex justify-between gap-2">
                    <ScoreRing label="Performance" score={(s as Scores).performance} />
                    <ScoreRing label="SEO" score={(s as Scores).seo} />
                    <ScoreRing label="Accessibility" score={(s as Scores).accessibility} />
                    <ScoreRing label="Best practices" score={(s as Scores)["best-practices"]} />
                  </div>
                </div>
              ))}
            </div>
          )}
          {audit.hook && (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-primary uppercase">Outreach hook</p>
                  <p className="mt-1 text-sm">{audit.hook}</p>
                </div>
                <CopyButton text={audit.hook} size="icon-sm" variant="ghost" label="Copy hook" />
              </div>
            </div>
          )}
          {audit.summary && <p className="text-sm">{audit.summary}</p>}
        </CardContent>
      </Card>

      {audit.problems.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Problems, ranked by impact</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-3">
              {audit.problems.map((p, i) => (
                <li key={`${p.title}-${i}`} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{i + 1}</span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{p.title}</span>
                      <span className={cn("rounded px-1.5 py-px text-[10px] font-semibold uppercase", IMPACT_STYLE[p.impact])}>{p.impact}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {p.category}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{p.detail}</p>
                    <p className="mt-0.5 text-xs">
                      <span className="font-medium">Fix:</span> {p.fix}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      {audit.mobile?.opportunities?.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Speed opportunities (mobile)</CardTitle>
            <CardDescription>
              {Object.entries(audit.mobile.metrics)
                .filter(([, v]) => v.display)
                .map(([k, v]) => `${k.toUpperCase()} ${v.display}`)
                .join(" · ")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-1 text-sm">
              {audit.mobile.opportunities.map((o) => (
                <li key={o.id} className="flex justify-between gap-3">
                  <span>{o.title}</span>
                  <span className="shrink-0 text-muted-foreground">{o.display}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {audit.raw && <RawChecks raw={audit.raw} />}
    </div>
  );
}

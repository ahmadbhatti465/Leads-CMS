"use client";

import { useMemo, useState, useTransition } from "react";
import { Check, ExternalLink, FileText, Loader2, Pencil, Send, Trash2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { deleteScript, markScriptUsed, saveScriptEdit, scriptFromTemplate } from "@/app/(app)/leads/[id]/script-actions";
import { CopyButton } from "@/components/copy-button";
import { Composer } from "@/components/outreach/composer";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useAgentTask } from "@/hooks/use-agent-task";
import { toastResult } from "@/lib/toast-result";
import { cn } from "@/lib/utils";
import { SCRIPT_KIND_LABEL, type ScriptKindValue } from "@/lib/validation/templates";
import { AiBadge, ProgressLog } from "./ai-ui";
import { safeHref } from "@/lib/safe-href";

export type ScriptView = {
  id: string;
  kind: ScriptKindValue;
  version: number;
  sequence: number | null;
  title: string | null;
  tone: string;
  language: string;
  subjects: string[];
  body: string;
  data: Record<string, unknown>;
  provider: string | null;
  model: string | null;
  usedAt: string | null;
  createdAt: string;
};

const REQUEST_KINDS = [
  { key: "email_sequence", label: "Cold email + follow-ups" },
  { key: "loom", label: "Loom video" },
  { key: "call", label: "Cold call" },
  { key: "dm_instagram", label: "Instagram DM" },
  { key: "dm_linkedin", label: "LinkedIn DM" },
  { key: "dm_facebook", label: "Facebook DM" },
] as const;

const KIND_ORDER: ScriptKindValue[] = ["COLD_EMAIL", "FOLLOWUP_EMAIL", "LOOM", "CALL", "DM_INSTAGRAM", "DM_LINKEDIN", "DM_FACEBOOK"];
const DM_PLATFORM: Partial<Record<ScriptKindValue, string>> = { DM_INSTAGRAM: "INSTAGRAM", DM_LINKEDIN: "LINKEDIN", DM_FACEBOOK: "FACEBOOK" };

function ScriptCard({ leadId, versions, socials }: { leadId: string; versions: ScriptView[]; socials: { platform: string; url: string }[] }) {
  const [selectedId, setSelectedId] = useState(versions[0].id);
  const s = versions.find((v) => v.id === selectedId) ?? versions[0];
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(s.body);
  const [subjects, setSubjects] = useState(s.subjects);
  const [pending, startTransition] = useTransition();
  const profile = DM_PLATFORM[s.kind] ? socials.find((x) => x.platform === DM_PLATFORM[s.kind]) : undefined;
  const followUp = typeof s.data.follow_up === "string" ? s.data.follow_up : null;
  const [sending, setSending] = useState(false);
  const sendChannel = s.kind.endsWith("EMAIL") ? "email" : s.kind.startsWith("DM_") ? "dm" : null;

  function select(id: string) {
    const v = versions.find((x) => x.id === id)!;
    setSelectedId(id);
    setBody(v.body);
    setSubjects(v.subjects);
    setEditing(false);
  }

  function save(asNewVersion: boolean) {
    startTransition(async () => {
      if (toastResult(await saveScriptEdit(s.id, { body, subjects, asNewVersion }))) setEditing(false);
    });
  }

  return (
    <Card className={cn("gap-3", s.usedAt && "border-success/40")}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
          {s.title ?? SCRIPT_KIND_LABEL[s.kind]}
          {s.usedAt && (
            <Badge variant="success">
              <Check /> Used
            </Badge>
          )}
        </CardTitle>
        <CardDescription className="text-xs">
          {s.provider === "template" ? "From template" : s.provider === "manual edit" ? "Edited" : s.model ?? "AI"} · {s.tone} ·{" "}
          {s.language === "roman_ur" ? "Roman Urdu" : s.language === "ur" ? "Urdu" : "English"}
        </CardDescription>
        <CardAction>
          {versions.length > 1 && (
            <NativeSelect aria-label="Version" wrapperClassName="w-24" className="h-8" value={s.id} onChange={(e) => select(e.target.value)}>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.version}
                </option>
              ))}
            </NativeSelect>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        {(s.subjects.length > 0 || editing) && (s.kind === "COLD_EMAIL" || s.kind === "FOLLOWUP_EMAIL") && (
          <div className="grid gap-1.5">
            <p className="text-xs font-medium text-muted-foreground">Subject options</p>
            {editing
              ? subjects.map((subj, i) => (
                  <Input key={i} value={subj} aria-label={`Subject ${i + 1}`} onChange={(e) => setSubjects((all) => all.map((x, j) => (j === i ? e.target.value : x)))} />
                ))
              : s.subjects.map((subj) => (
                  <div key={subj} className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-2 py-1 text-sm">
                    <span className="min-w-0 truncate">{subj}</span>
                    <CopyButton text={subj} size="icon-sm" variant="ghost" label="Copy subject" toastLabel="Subject copied" />
                  </div>
                ))}
          </div>
        )}
        {editing ? (
          <Textarea rows={12} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Script text" />
        ) : (
          <p className="text-sm whitespace-pre-wrap">{s.body}</p>
        )}
        {followUp && !editing && (
          <div className="rounded-md border border-dashed p-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-muted-foreground">Follow-up bump</p>
              <CopyButton text={followUp} size="icon-sm" variant="ghost" label="Copy follow-up" />
            </div>
            <p className="text-sm whitespace-pre-wrap">{followUp}</p>
          </div>
        )}
      </CardContent>
      <CardFooter className="flex-wrap gap-1.5">
        {editing ? (
          <>
            <Button size="sm" onClick={() => save(true)} disabled={pending}>
              {pending && <Loader2 className="animate-spin" />} Save as new version
            </Button>
            <Button size="sm" variant="outline" onClick={() => save(false)} disabled={pending}>
              Overwrite v{s.version}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => select(s.id)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            {sendChannel && (
              <Button size="sm" onClick={() => setSending(true)}>
                <Send /> Send…
              </Button>
            )}
            <CopyButton text={s.body} label={s.kind.endsWith("EMAIL") ? "Copy body" : "Copy"} toastLabel="Copied to clipboard" />
            {profile && safeHref(profile.url) && (
              <Button size="sm" variant="outline" asChild>
                <a href={safeHref(profile.url)!} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open profile
                </a>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => startTransition(async () => void toastResult(await markScriptUsed(s.id, !s.usedAt)))}>
              <Check /> {s.usedAt ? "Unmark used" : "Mark used"}
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Delete this version" disabled={pending} onClick={() => startTransition(async () => void toastResult(await deleteScript(s.id)))}>
              <Trash2 />
            </Button>
          </>
        )}
      </CardFooter>
      {sending && sendChannel && (
        <Dialog open onOpenChange={setSending}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{s.title ?? SCRIPT_KIND_LABEL[s.kind]}</DialogTitle>
            </DialogHeader>
            <Composer
              leadId={leadId}
              channel={sendChannel}
              subjects={s.subjects}
              body={s.body}
              scriptId={s.id}
              dmPlatform={DM_PLATFORM[s.kind]?.toLowerCase()}
              onDone={() => setSending(false)}
            />
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

export function ScriptsPanel({
  leadId,
  scripts,
  templates,
  socials,
  hasAiKey,
}: {
  leadId: string;
  scripts: ScriptView[];
  templates: { id: string; name: string; kind: ScriptKindValue }[];
  socials: { platform: string; url: string }[];
  hasAiKey: boolean;
}) {
  const task = useAgentTask("scripts");
  const [kinds, setKinds] = useState<string[]>(["email_sequence"]);
  const [tone, setTone] = useState("friendly");
  const [language, setLanguage] = useState("en");
  const [instructions, setInstructions] = useState("");
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const [lastCached, setLastCached] = useState(false);
  const [pending, startTransition] = useTransition();

  const groups = useMemo(() => {
    const map = new Map<string, ScriptView[]>();
    for (const s of scripts) {
      const key = `${s.kind}:${s.sequence ?? ""}`;
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return [...map.values()]
      .map((v) => v.sort((a, b) => b.version - a.version))
      .sort((a, b) => KIND_ORDER.indexOf(a[0].kind) - KIND_ORDER.indexOf(b[0].kind) || (a[0].sequence ?? 0) - (b[0].sequence ?? 0));
  }, [scripts]);

  async function generate(force: boolean) {
    const done = await task.run({ leadId, kinds, tone, language, instructions: instructions || undefined, force });
    if (!done) return;
    setLastCached(!!done.cached);
    if (done.cached) toast.info("These scripts already exist for the same inputs — no AI used. Click Regenerate for fresh ones.");
    else toast.success(`Generated ${done.scripts} script${done.scripts === 1 ? "" : "s"}`);
    for (const w of done.warnings ?? []) toast.warning(w);
  }

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Generate scripts</CardTitle>
          <CardDescription>Personalized from their website research, audit findings and your profile.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Script types">
            {REQUEST_KINDS.map((k) => {
              const on = kinds.includes(k.key);
              return (
                <button
                  key={k.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setKinds((all) => (on ? all.filter((x) => x !== k.key) : [...all, k.key]))}
                  className={cn("rounded-md border px-2.5 py-1.5 text-xs font-medium", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}
                >
                  {k.label}
                </button>
              );
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField id="tone" label="Tone">
              <NativeSelect id="tone" value={tone} onChange={(e) => setTone(e.target.value)}>
                <option value="friendly">Friendly</option>
                <option value="professional">Professional</option>
                <option value="direct">Direct</option>
              </NativeSelect>
            </FormField>
            <FormField id="language" label="Language">
              <NativeSelect id="language" value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="en">English</option>
                <option value="roman_ur">Roman Urdu</option>
                <option value="ur">Urdu</option>
              </NativeSelect>
            </FormField>
            <FormField id="instructions" label="Extra instructions" hint="Optional">
              <Input id="instructions" value={instructions} maxLength={1000} onChange={(e) => setInstructions(e.target.value)} placeholder="Mention their new branch" />
            </FormField>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => generate(false)} disabled={task.running || !kinds.length || !hasAiKey}>
              {task.running ? <Loader2 className="animate-spin" /> : <Wand2 />} Generate <AiBadge className="bg-primary-foreground/20 text-primary-foreground" />
            </Button>
            {lastCached && (
              <Button variant="outline" onClick={() => generate(true)} disabled={task.running}>
                Regenerate anyway
              </Button>
            )}
            {!hasAiKey && <span className="text-xs text-muted-foreground">Add an AI key in Settings to generate — or use a template below (free).</span>}
          </div>
          <ProgressLog {...task} />

          {templates.length > 0 && (
            <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-end">
              <FormField id="template" label="Or fill a template (free, no AI)" className="flex-1">
                <NativeSelect id="template" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} · {SCRIPT_KIND_LABEL[t.kind]}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <Button variant="outline" disabled={pending || !templateId} onClick={() => startTransition(async () => void toastResult(await scriptFromTemplate(leadId, templateId)))}>
                {pending ? <Loader2 className="animate-spin" /> : <FileText />} Use template
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {groups.length ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {groups.map((versions) => (
            <ScriptCard key={`${versions[0].kind}-${versions[0].sequence}-${versions.map((v) => v.id).join()}`} leadId={leadId} versions={versions} socials={socials} />
          ))}
        </div>
      ) : (
        !task.running && <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No scripts yet.</p>
      )}
    </div>
  );
}

"use client";

import { useRef, useState, useTransition } from "react";
import { Copy, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { CopyButton } from "@/components/copy-button";
import { FormField } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { fillTemplate, TEMPLATE_VARIABLES, type TemplateValues } from "@/lib/templates";
import { toastResult } from "@/lib/toast-result";
import { SCRIPT_KIND_LABEL, SCRIPT_KINDS, type TemplateInput } from "@/lib/validation/templates";
import { deleteTemplate, duplicateTemplate, saveTemplate } from "./actions";

type Template = TemplateInput & { id: string };
type Sample = { id: string; name: string; values: TemplateValues };

const EMPTY: TemplateInput = { name: "", kind: "COLD_EMAIL", subject: "", body: "", language: "en", isActive: true };
const LANGS = { en: "English", ur: "Urdu", roman_ur: "Roman Urdu" } as const;
const hasSubject = (kind: string) => kind === "COLD_EMAIL" || kind === "FOLLOWUP_EMAIL";

function Editor({
  open,
  onOpenChange,
  initial,
  samples,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial: Template | null;
  samples: Sample[];
}) {
  const [values, setValues] = useState<TemplateInput>(initial ?? EMPTY);
  const [sampleId, setSampleId] = useState(samples[0]?.id ?? "");
  const [pending, startTransition] = useTransition();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const set = <K extends keyof TemplateInput>(k: K, v: TemplateInput[K]) => setValues((s) => ({ ...s, [k]: v }));

  const sample = samples.find((s) => s.id === sampleId)?.values ?? {};
  const preview = { subject: fillTemplate(values.subject, sample), body: fillTemplate(values.body, sample) };

  function insertVar(key: string) {
    const el = bodyRef.current;
    const token = `{${key}}`;
    if (!el) return set("body", values.body + token);
    const start = el.selectionStart ?? values.body.length;
    const end = el.selectionEnd ?? start;
    set("body", values.body.slice(0, start) + token + values.body.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit template" : "New template"}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-5 lg:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            startTransition(async () => {
              if (toastResult(await saveTemplate(initial?.id ?? null, values))) onOpenChange(false);
            });
          }}
        >
          <div className="grid content-start gap-4">
            <FormField id="t-name" label="Name">
              <Input id="t-name" value={values.name} onChange={(e) => set("name", e.target.value)} placeholder="Cold email — slow site" />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField id="t-kind" label="Type">
                <NativeSelect id="t-kind" value={values.kind} onChange={(e) => set("kind", e.target.value as TemplateInput["kind"])}>
                  {SCRIPT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {SCRIPT_KIND_LABEL[k]}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField id="t-lang" label="Language">
                <NativeSelect id="t-lang" value={values.language} onChange={(e) => set("language", e.target.value as TemplateInput["language"])}>
                  {Object.entries(LANGS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
            </div>
            {hasSubject(values.kind) && (
              <FormField id="t-subject" label="Subject">
                <Input id="t-subject" value={values.subject} onChange={(e) => set("subject", e.target.value)} placeholder="Quick note about {website}" />
              </FormField>
            )}
            <FormField id="t-body" label="Text">
              <Textarea id="t-body" ref={bodyRef} rows={12} value={values.body} onChange={(e) => set("body", e.target.value)} />
            </FormField>
            <div className="flex flex-wrap gap-1">
              {TEMPLATE_VARIABLES.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  title={v.label}
                  onClick={() => insertVar(v.key)}
                  className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] hover:bg-accent"
                >
                  {`{${v.key}}`}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={values.isActive} onCheckedChange={(v) => set("isActive", v)} /> Active (shown when picking templates)
            </label>
          </div>

          <div className="grid content-start gap-3 rounded-lg border bg-muted/30 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Preview</p>
              {samples.length > 0 && (
                <NativeSelect aria-label="Preview with lead" wrapperClassName="w-52" value={sampleId} onChange={(e) => setSampleId(e.target.value)}>
                  {samples.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </div>
            {hasSubject(values.kind) && values.subject && <p className="text-sm font-semibold">{preview.subject.text}</p>}
            <p className="min-h-24 text-sm whitespace-pre-wrap">{preview.body.text || <span className="text-muted-foreground">Start typing…</span>}</p>
            {preview.body.missing.length + preview.subject.missing.length > 0 && (
              <p className="text-xs text-amber-700 dark:text-warning">
                This lead has no value for {[...new Set([...preview.subject.missing, ...preview.body.missing])].map((m) => `{${m}}`).join(", ")} — a fallback is used.
              </p>
            )}
          </div>

          <DialogFooter className="lg:col-span-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              Save template
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TemplateLibrary({ templates, samples }: { templates: Template[]; samples: Sample[] }) {
  const [editing, setEditing] = useState<Template | null>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<string>("");
  const [pending, startTransition] = useTransition();
  const sample = samples[0]?.values ?? {};
  const visible = filter ? templates.filter((t) => t.kind === filter) : templates;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect aria-label="Filter by type" wrapperClassName="w-48" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All types</option>
          {SCRIPT_KINDS.map((k) => (
            <option key={k} value={k}>
              {SCRIPT_KIND_LABEL[k]}
            </option>
          ))}
        </NativeSelect>
        <Button
          className="ml-auto"
          onClick={() => {
            setEditing(null);
            setOpen(true);
          }}
        >
          <Plus /> New template
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((t) => {
          const filled = fillTemplate(t.body, sample).text;
          return (
            <Card key={t.id} className={t.isActive ? "" : "opacity-60"}>
              <CardHeader>
                <CardTitle className="text-sm">{t.name}</CardTitle>
                <CardDescription className="flex flex-wrap gap-1.5">
                  <Badge variant="secondary">{SCRIPT_KIND_LABEL[t.kind]}</Badge>
                  {t.language !== "en" && <Badge variant="outline">{LANGS[t.language]}</Badge>}
                  {!t.isActive && <Badge variant="outline">Inactive</Badge>}
                </CardDescription>
                <CardAction className="flex gap-0.5">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Edit"
                    onClick={() => {
                      setEditing(t);
                      setOpen(true);
                    }}
                  >
                    <Pencil />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Duplicate" disabled={pending} onClick={() => startTransition(async () => void toastResult(await duplicateTemplate(t.id)))}>
                    <Copy />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Delete" disabled={pending} onClick={() => startTransition(async () => void toastResult(await deleteTemplate(t.id)))}>
                    <Trash2 />
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="grid gap-2">
                {t.subject && <p className="text-sm font-medium">{t.subject}</p>}
                <p className="line-clamp-6 text-sm whitespace-pre-wrap text-muted-foreground">{t.body}</p>
                <div>
                  <CopyButton text={filled} label="Copy filled" toastLabel={`Copied (filled for ${samples[0]?.name ?? "sample"})`} />
                </div>
              </CardContent>
            </Card>
          );
        })}
        {visible.length === 0 && (
          <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground md:col-span-2 xl:col-span-3">
            No templates yet. Create one with {"{first_name}"}, {"{problem}"} and other variables.
          </p>
        )}
      </div>

      {open && <Editor key={editing?.id ?? "new"} open={open} onOpenChange={setOpen} initial={editing} samples={samples} />}
    </div>
  );
}

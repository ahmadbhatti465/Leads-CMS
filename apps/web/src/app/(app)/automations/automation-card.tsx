"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Play } from "lucide-react";
import { FormField } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { automation, type AutomationId, type FieldSpec } from "@/lib/automations/definitions";
import { toastResult } from "@/lib/toast-result";
import { startAutomation } from "./actions";

export type AutomationView = {
  id: AutomationId;
  workflow: string;
  title: string;
  description: string;
  tag: string;
  tagHref: string | null;
  settings: Record<string, unknown>;
  lastRun: string | null;
  leadsSince: number | null;
};

export function AutomationCard({ view }: { view: AutomationView }) {
  const fields = automation(view.id)!.fields as readonly FieldSpec[];
  const [values, setValues] = useState<Record<string, unknown>>(view.settings);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const set = (key: string, value: unknown) => setValues((v) => ({ ...v, [key]: value }));

  function run(e: React.FormEvent) {
    e.preventDefault();
    // Same rules as the server, so mistakes show next to the field before anything is sent.
    const parsed = automation(view.id)!.schema.safeParse(values);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    startTransition(async () => void toastResult(await startAutomation(view.id, parsed.data)));
  }

  return (
    <Card>
      <form onSubmit={run} className="flex h-full flex-col gap-5">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {view.title}
            <Badge variant="outline" className="font-normal">
              n8n {view.workflow}
            </Badge>
          </CardTitle>
          <CardDescription>{view.description}</CardDescription>
        </CardHeader>
        <CardContent className="grid flex-1 gap-4 sm:grid-cols-2">
          {fields.map((f) => (
            <Field key={f.key} spec={f} id={`${view.id}-${f.key}`} value={values[f.key]} error={errors[f.key]} onChange={(v) => set(f.key, v)} />
          ))}
        </CardContent>
        <CardFooter className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {view.lastRun ? (
              <>
                Last run {view.lastRun}
                {view.leadsSince != null && ` · ${view.leadsSince} new lead${view.leadsSince === 1 ? "" : "s"} since`}
              </>
            ) : (
              "Not run from LeadFlow yet"
            )}
            {view.tagHref && (
              <>
                {" · "}
                <Link href={view.tagHref} className="underline">
                  See “{view.tag}” leads
                </Link>
              </>
            )}
          </p>
          <Button type="submit" size="sm" disabled={pending}>
            <Play className="size-4" />
            {pending ? "Starting…" : "Run now"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function Field({ spec, id, value, error, onChange }: { spec: FieldSpec; id: string; value: unknown; error?: string; onChange: (v: unknown) => void }) {
  if (spec.type === "switch") {
    return (
      <div className="flex items-start gap-3 sm:col-span-2">
        <Switch id={id} checked={!!value} onCheckedChange={onChange} />
        <div className="grid gap-1">
          <label htmlFor={id} className="text-sm font-medium leading-none">
            {spec.label}
          </label>
          {spec.hint && <p className="text-xs text-muted-foreground">{spec.hint}</p>}
        </div>
      </div>
    );
  }
  if (spec.type === "multi") {
    const selected = Array.isArray(value) ? (value as string[]) : [];
    return (
      <FormField id={id} label={spec.label} hint={spec.hint} error={error} className="sm:col-span-2">
        <div id={id} className="flex flex-wrap gap-x-4 gap-y-2">
          {Object.entries(spec.options).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={selected.includes(key)}
                onCheckedChange={(on) => onChange(on ? [...selected, key] : selected.filter((s) => s !== key))}
              />
              {label}
            </label>
          ))}
        </div>
      </FormField>
    );
  }
  return (
    <FormField id={id} label={spec.label} hint={spec.hint} error={error}>
      {spec.type === "select" ? (
        <NativeSelect id={id} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
          {Object.entries(spec.options).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </NativeSelect>
      ) : spec.type === "number" ? (
        <Input id={id} type="number" min={spec.min} max={spec.max} value={String(value ?? "")} onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} />
      ) : (
        <Input id={id} value={String(value ?? "")} placeholder={spec.placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </FormField>
  );
}

"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { toastResult } from "@/lib/toast-result";
import { SCRIPT_KIND_LABEL, type ScriptKindValue } from "@/lib/validation/templates";
import { deleteSequence, saveSequence } from "./actions";

export type StepDraft = {
  id?: string;
  dayOffset: number;
  channel: "EMAIL" | "CALL" | "LOOM" | "DM";
  mode: "TEMPLATE" | "AI";
  templateId: string | null;
  templateBId: string | null;
  instruction: string | null;
};

type Template = { id: string; name: string; kind: ScriptKindValue };

const CHANNELS = [
  { value: "EMAIL", label: "Email" },
  { value: "LOOM", label: "Loom video" },
  { value: "CALL", label: "Call" },
  { value: "DM", label: "Social DM" },
] as const;

const KINDS_FOR: Record<StepDraft["channel"], ScriptKindValue[]> = {
  EMAIL: ["COLD_EMAIL", "FOLLOWUP_EMAIL"],
  DM: ["DM_INSTAGRAM", "DM_LINKEDIN", "DM_FACEBOOK"],
  LOOM: ["LOOM"],
  CALL: ["CALL"],
};

function TemplateSelect({ value, onChange, templates, channel, label, optional }: {
  value: string | null;
  onChange: (v: string | null) => void;
  templates: Template[];
  channel: StepDraft["channel"];
  label: string;
  optional?: boolean;
}) {
  const options = templates.filter((t) => KINDS_FOR[channel].includes(t.kind));
  return (
    <NativeSelect aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{optional ? "No B variant" : options.length ? "Pick a template…" : "No templates for this channel"}</option>
      {options.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name} ({SCRIPT_KIND_LABEL[t.kind]})
        </option>
      ))}
    </NativeSelect>
  );
}

export function SequenceBuilder({
  id,
  initial,
  templates,
}: {
  id: string | null;
  initial: { name: string; description: string; isActive: boolean; steps: StepDraft[] };
  templates: Template[];
}) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [isActive, setIsActive] = useState(initial.isActive);
  const [steps, setSteps] = useState(initial.steps);
  const [pending, startTransition] = useTransition();
  const [armed, setArmed] = useState(false);

  const update = (i: number, patch: Partial<StepDraft>) => setSteps((s) => s.map((st, j) => (j === i ? { ...st, ...patch } : st)));
  const move = (i: number, dir: -1 | 1) =>
    setSteps((s) => {
      const n = [...s];
      [n[i], n[i + dir]] = [n[i + dir], n[i]];
      return n;
    });

  function save() {
    startTransition(async () => {
      const res = await saveSequence(id, { name, description, isActive, steps });
      if (toastResult(res) && !id) router.push(`/sequences/${res.data.id}`);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Steps</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <FormField id="seq-name" label="Name">
            <Input id="seq-name" value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <Switch checked={isActive} onCheckedChange={setIsActive} /> Active
          </label>
          <FormField id="seq-desc" label="Description" className="sm:col-span-2">
            <Input id="seq-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" />
          </FormField>
        </div>

        <ol className="grid gap-3">
          {steps.map((st, i) => (
            <li key={st.id ?? `new-${i}`} className="grid gap-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-end gap-2">
                <span className="flex size-7 items-center justify-center self-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{i + 1}</span>
                <FormField id={`day-${i}`} label="Day" className="w-20">
                  <Input id={`day-${i}`} type="number" min={0} max={365} value={st.dayOffset} onChange={(e) => update(i, { dayOffset: Number(e.target.value) })} />
                </FormField>
                <FormField id={`ch-${i}`} label="Channel" className="w-36">
                  <NativeSelect
                    id={`ch-${i}`}
                    value={st.channel}
                    onChange={(e) => update(i, { channel: e.target.value as StepDraft["channel"], templateId: null, templateBId: null })}
                  >
                    {CHANNELS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                <FormField id={`mode-${i}`} label="Draft with" className="w-44">
                  <NativeSelect id={`mode-${i}`} value={st.mode} onChange={(e) => update(i, { mode: e.target.value as StepDraft["mode"] })}>
                    <option value="TEMPLATE">Template (free)</option>
                    <option value="AI">AI follow-up agent ✨</option>
                  </NativeSelect>
                </FormField>
                <div className="ml-auto flex gap-0.5">
                  <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Remove step" disabled={steps.length <= 1} onClick={() => setSteps((s) => s.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </Button>
                </div>
              </div>
              {st.mode === "TEMPLATE" ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <TemplateSelect label={`Step ${i + 1} template`} value={st.templateId} onChange={(v) => update(i, { templateId: v })} templates={templates} channel={st.channel} />
                  <TemplateSelect
                    label={`Step ${i + 1} B variant`}
                    value={st.templateBId}
                    onChange={(v) => update(i, { templateBId: v })}
                    templates={templates.filter((t) => t.id !== st.templateId)}
                    channel={st.channel}
                    optional
                  />
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Sparkles className="size-4 shrink-0 text-primary" />
                  <Input
                    aria-label={`Step ${i + 1} AI instruction`}
                    placeholder="Optional guidance for the AI, e.g. “mention their Google reviews”"
                    value={st.instruction ?? ""}
                    onChange={(e) => update(i, { instruction: e.target.value })}
                  />
                </div>
              )}
            </li>
          ))}
        </ol>
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={steps.length >= 20}
          onClick={() =>
            setSteps((s) => [...s, { dayOffset: (s.at(-1)?.dayOffset ?? 0) + 3, channel: "EMAIL", mode: "AI", templateId: null, templateBId: null, instruction: null }])
          }
        >
          <Plus /> Add step
        </Button>
        <p className="text-xs text-muted-foreground">
          “Day” counts from when a lead is added. Steps land in your working hours. AI steps are drafted from the full conversation
          history when they become due; with a B variant, leads are split evenly between the two templates.
        </p>
      </CardContent>
      <CardFooter className="justify-between gap-2">
        {id ? (
          <Button
            variant={armed ? "destructive" : "ghost"}
            onBlur={() => setArmed(false)}
            onClick={() => (armed ? startTransition(async () => { if (toastResult(await deleteSequence(id))) router.push("/sequences"); }) : setArmed(true))}
          >
            <Trash2 /> {armed ? "Confirm delete" : "Delete"}
          </Button>
        ) : (
          <span />
        )}
        <Button onClick={save} disabled={pending}>
          {pending && <Loader2 className="animate-spin" />} Save sequence
        </Button>
      </CardFooter>
    </Card>
  );
}

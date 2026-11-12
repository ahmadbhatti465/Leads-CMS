"use client";

import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckCircle2, ExternalLink, KeyRound, Loader2, PlugZap, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import type { AiProvider } from "@leadflow/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { FormField } from "@/components/form-field";
import { aiPrefsSchema, type AiPrefsInput } from "@/lib/validation/settings";
import { deleteApiKey, saveAiPrefs, saveApiKey, testApiKey } from "../actions";
import { SaveButton, toastResult } from "../save-button";

export type ProviderView = {
  provider: AiProvider;
  label: string;
  keysUrl: string;
  docsUrl: string;
  masked: string | null;
  lastTestOk: boolean | null;
  lastTestMsg: string | null;
  lastTestedAt: string | null;
};

const AGENT_LABELS: Record<string, { label: string; hint: string }> = {
  research: { label: "Research", hint: "Summarizes the lead's business from their website" },
  audit: { label: "Audit summary", hint: "Turns raw audit findings into a ranked problem list" },
  social: { label: "Social audit", hint: "Reads pasted social profiles and screenshots (needs a model that accepts images)" },
  script_writer: { label: "Script writer", hint: "Loom, call, email and DM scripts" },
  followup: { label: "Follow-up drafts", hint: "Drafts the next message from conversation history" },
  reply_classifier: { label: "Reply classifier", hint: "Classifies pasted replies (cheap model is fine)" },
};

const PROVIDER_LABELS: Record<AiProvider, string> = { OPENAI: "OpenAI", GEMINI: "Gemini", ANTHROPIC: "Claude", OPENCODE: "OpenCode" };

function ProviderCard({ view, onModels }: { view: ProviderView; onModels: (models: string[]) => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | "delete" | null>(null);

  async function run(kind: "save" | "test" | "delete") {
    setBusy(kind);
    try {
      if (kind === "save") {
        // The key is stored even if the live test fails, so clear the field either way.
        toastResult(await saveApiKey({ provider: view.provider, apiKey: key }));
        setKey("");
      } else if (kind === "test") {
        const r = await testApiKey(view.provider);
        if (r.ok) {
          toast.success(r.message);
          onModels(r.models);
        } else toast.error(r.message);
      } else {
        toastResult(await deleteApiKey(view.provider));
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-4 text-muted-foreground" />
          {view.label}
        </CardTitle>
        <CardDescription>
          <a href={view.keysUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
            Get a key <ExternalLink className="size-3" />
          </a>
          <span className="mx-2">·</span>
          <a href={view.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
            Model list <ExternalLink className="size-3" />
          </a>
        </CardDescription>
        <CardAction>
          {view.masked ? (
            view.lastTestOk === false ? (
              <Badge variant="destructive">
                <XCircle /> Failing
              </Badge>
            ) : (
              <Badge variant="success">
                <CheckCircle2 /> Connected
              </Badge>
            )
          ) : (
            <Badge variant="secondary">Not set</Badge>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        {view.masked && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <code className="rounded bg-muted px-2 py-0.5 font-mono text-xs">{view.masked}</code>
            {view.lastTestMsg && (
              <span className={view.lastTestOk ? "text-muted-foreground" : "text-destructive"}>{view.lastTestMsg}</span>
            )}
          </div>
        )}
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim()) run("save");
          }}
        >
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={view.masked ? "Paste a new key to replace" : "Paste API key"}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-label={`${view.label} API key`}
          />
          <Button type="submit" disabled={!key.trim() || busy !== null}>
            {busy === "save" && <Loader2 className="animate-spin" />}
            Save key
          </Button>
        </form>
      </CardContent>
      {view.masked && (
        <CardFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={() => run("test")} disabled={busy !== null}>
            {busy === "test" ? <Loader2 className="animate-spin" /> : <PlugZap />}
            Test connection
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => run("delete")}
            disabled={busy !== null}
          >
            <Trash2 /> Remove
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}

function PrefsForm({ prefs, models }: { prefs: AiPrefsInput; models: Record<AiProvider, string[]> }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<AiPrefsInput>({ resolver: zodResolver(aiPrefsSchema), defaultValues: prefs });
  const { register, formState, control } = form;
  const overrides = useWatch({ control, name: "agentOverrides" });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      if (toastResult(await saveAiPrefs(values))) form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit}>
      {(Object.keys(models) as AiProvider[]).map((p) => (
        <datalist key={p} id={`models-${p}`}>
          {models[p].map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Models & routing</CardTitle>
          <CardDescription>
            Pick a default, and optionally route specific agents to another provider. If a provider fails, LeadFlow
            automatically retries with your next configured provider. Use “Test connection” to load the model names your
            key can use.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6">
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <FormField id="defaultProvider" label="Default provider">
              <NativeSelect id="defaultProvider" {...register("defaultProvider")}>
                {(Object.keys(PROVIDER_LABELS) as AiProvider[]).map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_LABELS[p]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            {(Object.keys(PROVIDER_LABELS) as AiProvider[]).map((p) => (
              <FormField key={p} id={`model-${p}`} label={`${PROVIDER_LABELS[p]} model`}>
                <Input id={`model-${p}`} list={`models-${p}`} {...register(`defaultModels.${p}`)} />
              </FormField>
            ))}
          </div>

          <div className="grid gap-2">
            <p className="text-sm font-medium">Per-agent overrides</p>
            <div className="divide-y rounded-lg border">
              {Object.entries(AGENT_LABELS).map(([agent, meta]) => {
                const provider = (overrides?.[agent]?.provider ?? "") as AiProvider | "";
                return (
                  <div key={agent} className="grid gap-2 p-3 sm:grid-cols-[1fr_10rem_14rem] sm:items-center">
                    <div>
                      <p className="text-sm font-medium">{meta.label}</p>
                      <p className="text-xs text-muted-foreground">{meta.hint}</p>
                    </div>
                    <NativeSelect aria-label={`${meta.label} provider`} {...register(`agentOverrides.${agent}.provider`)}>
                      <option value="">Use default</option>
                      {(Object.keys(PROVIDER_LABELS) as AiProvider[]).map((p) => (
                        <option key={p} value={p}>
                          {PROVIDER_LABELS[p]}
                        </option>
                      ))}
                    </NativeSelect>
                    <Input
                      aria-label={`${meta.label} model`}
                      placeholder={provider ? "Provider's default model" : "—"}
                      disabled={!provider}
                      list={provider ? `models-${provider}` : undefined}
                      {...register(`agentOverrides.${agent}.model`)}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <FormField
            id="monthlyBudgetUsd"
            label="Monthly AI budget (USD)"
            hint="Optional. You'll get a warning when estimated spend passes this amount."
            error={formState.errors.monthlyBudgetUsd?.message}
            className="max-w-xs"
          >
            <Input id="monthlyBudgetUsd" type="number" min={0} step="0.01" placeholder="e.g. 10" {...register("monthlyBudgetUsd")} />
          </FormField>
          <div className="flex max-w-xl items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium">Stop AI at the budget</p>
              <p className="text-sm text-muted-foreground">
                Once this month&apos;s estimated spend reaches the budget, AI buttons and automatic AI drafts pause until next
                month. Free website checks keep working.
              </p>
            </div>
            <Controller
              control={control}
              name="budgetHardStop"
              render={({ field }) => <Switch checked={!!field.value} onCheckedChange={field.onChange} aria-label="Stop AI at the budget" />}
            />
          </div>
        </CardContent>
        <CardFooter className="justify-end">
          <SaveButton pending={pending} dirty={formState.isDirty} />
        </CardFooter>
      </Card>
    </form>
  );
}

export function AiSettings({ providers, prefs }: { providers: ProviderView[]; prefs: AiPrefsInput }) {
  const [models, setModels] = useState<Record<AiProvider, string[]>>({ OPENAI: [], GEMINI: [], ANTHROPIC: [], OPENCODE: [] });

  return (
    <div className="grid gap-6">
      <p className="rounded-lg border border-dashed bg-muted/40 p-3 text-sm text-muted-foreground">
        Keys are encrypted (AES-256-GCM) before they&apos;re stored and are never sent back to your browser. AI is the only
        paid part of LeadFlow — you pay the provider directly with your own key.
      </p>
      <div className="grid gap-4 xl:grid-cols-3">
        {providers.map((p) => (
          <ProviderCard
            key={p.provider}
            view={p}
            onModels={(list) => setModels((m) => ({ ...m, [p.provider]: list }))}
          />
        ))}
      </div>
      <PrefsForm prefs={prefs} models={models} />
    </div>
  );
}

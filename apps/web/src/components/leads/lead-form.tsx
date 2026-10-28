"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { saveLead } from "@/app/(app)/leads/actions";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { leadFormSchema, type LeadFormInput, type LeadFormValues } from "@/lib/leads/schemas";

type CustomField = { key: string; label: string; type: "TEXT" | "NUMBER" | "DATE" | "URL" | "SELECT"; options: string[] };

const SOCIALS = [
  ["instagram", "Instagram", "https://instagram.com/…"],
  ["facebook", "Facebook", "https://facebook.com/…"],
  ["linkedin", "LinkedIn", "https://linkedin.com/in/…"],
  ["x", "X / Twitter", "https://x.com/…"],
  ["tiktok", "TikTok", "https://tiktok.com/@…"],
  ["youtube", "YouTube", "https://youtube.com/@…"],
] as const;

export function LeadForm({
  leadId,
  defaults,
  stages,
  customFields,
}: {
  leadId: string | null;
  defaults: LeadFormInput;
  stages: { id: string; name: string }[];
  customFields: CustomField[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useForm<LeadFormInput, unknown, LeadFormValues>({ resolver: zodResolver(leadFormSchema), defaultValues: defaults });
  const { register, formState, setError } = form;
  const err = (k: string) => (formState.errors as Record<string, { message?: string }>)[k]?.message;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const res = await saveLead(leadId, values);
      if (!res.ok) {
        for (const [field, message] of Object.entries(res.fieldErrors ?? {})) {
          setError(field as keyof LeadFormInput, { message });
        }
        toast.error(res.error);
        return;
      }
      toast.success(res.message);
      router.push(`/leads/${res.data.id}`);
      router.refresh();
    }),
  );

  return (
    <form onSubmit={onSubmit} className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Contact</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <FormField id="name" label="Name *" error={err("name")}>
            <Input id="name" autoFocus={!leadId} {...register("name")} />
          </FormField>
          <FormField id="firstName" label="First name" hint="Used as {first_name}. Guessed from name if empty." error={err("firstName")}>
            <Input id="firstName" {...register("firstName")} />
          </FormField>
          <FormField id="company" label="Company" error={err("company")}>
            <Input id="company" {...register("company")} />
          </FormField>
          <FormField id="email" label="Email" error={err("email")}>
            <Input id="email" type="email" {...register("email")} />
          </FormField>
          <FormField id="phone" label="Phone" hint="Local numbers use your default country." error={err("phone")}>
            <Input id="phone" type="tel" {...register("phone")} />
          </FormField>
          <FormField id="website" label="Website" error={err("website")}>
            <Input id="website" placeholder="example.com" {...register("website")} />
          </FormField>
          <FormField id="country" label="Country" hint="2-letter code like PK, or a name" error={err("country")}>
            <Input id="country" {...register("country")} />
          </FormField>
          <FormField id="city" label="City" error={err("city")}>
            <Input id="city" {...register("city")} />
          </FormField>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Social profiles</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          {SOCIALS.map(([key, label, placeholder]) => (
            <FormField key={key} id={key} label={label} error={err(key)}>
              <Input id={key} placeholder={placeholder} {...register(key)} />
            </FormField>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Pipeline & notes</CardTitle>
          <CardDescription>“Problem found” is used by the AI to write specific outreach.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <FormField id="stageId" label="Stage">
            <NativeSelect id="stageId" {...register("stageId")}>
              <option value="">No stage</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="nextFollowUpAt" label="Next follow-up" error={err("nextFollowUpAt")}>
            <Input id="nextFollowUpAt" type="date" {...register("nextFollowUpAt")} />
          </FormField>
          <FormField id="niche" label="Niche" error={err("niche")}>
            <Input id="niche" placeholder="Dental clinic" {...register("niche")} />
          </FormField>
          <FormField id="source" label="Source" error={err("source")}>
            <Input id="source" placeholder="Google Maps" {...register("source")} />
          </FormField>
          <FormField id="dealValue" label="Deal value" hint="Expected or won value" error={err("dealValue")}>
            <Input id="dealValue" type="number" min={0} step="0.01" {...register("dealValue")} />
          </FormField>
          <div className="hidden sm:block" />
          <FormField id="problemFound" label="Problem found" error={err("problemFound")} className="sm:col-span-2">
            <Textarea id="problemFound" rows={3} placeholder="e.g. Homepage takes 9s to load on mobile; no meta descriptions." {...register("problemFound")} />
          </FormField>
          <FormField id="notes" label="Notes" error={err("notes")} className="sm:col-span-2">
            <Textarea id="notes" rows={3} {...register("notes")} />
          </FormField>
        </CardContent>
      </Card>

      {customFields.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Custom fields</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            {customFields.map((f) => (
              <FormField key={f.key} id={`custom-${f.key}`} label={f.label}>
                {f.type === "SELECT" ? (
                  <NativeSelect id={`custom-${f.key}`} {...register(`custom.${f.key}`)}>
                    <option value="">—</option>
                    {f.options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </NativeSelect>
                ) : (
                  <Input
                    id={`custom-${f.key}`}
                    type={f.type === "NUMBER" ? "number" : f.type === "DATE" ? "date" : f.type === "URL" ? "url" : "text"}
                    {...register(`custom.${f.key}`)}
                  />
                )}
              </FormField>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="sticky bottom-0 z-10 py-3">
        <CardFooter className="justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            {leadId ? "Save lead" : "Add lead"}
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}

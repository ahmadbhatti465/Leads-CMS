"use client";

import { useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/form-field";
import { outreachSchema, type OutreachInput } from "@/lib/validation/settings";
import { saveOutreach } from "../actions";
import { SaveButton, toastResult } from "../save-button";

export function OutreachForm({ defaults }: { defaults: OutreachInput }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<z.input<typeof outreachSchema>, unknown, OutreachInput>({
    resolver: zodResolver(outreachSchema),
    defaultValues: defaults,
  });
  const { register, formState, control } = form;
  const footerEnabled = useWatch({ control, name: "optOutFooterEnabled" });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      if (toastResult(await saveOutreach(values))) form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit}>
      <Card>
        <CardHeader>
          <CardTitle>Outreach</CardTitle>
          <CardDescription>
            LeadFlow never sends email for you. These settings protect your own mailbox from spam flags.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <FormField
            id="dailyEmailLimit"
            label="Daily email soft limit"
            hint="You'll get a warning after this many emails marked as sent in a day."
            error={formState.errors.dailyEmailLimit?.message}
          >
            <Input id="dailyEmailLimit" type="number" min={1} max={500} {...register("dailyEmailLimit")} />
          </FormField>
          <FormField
            id="defaultCountry"
            label="Default phone country"
            hint="Used to normalize phone numbers without a + prefix (e.g. PK, US, GB)."
            error={formState.errors.defaultCountry?.message}
          >
            <Input id="defaultCountry" maxLength={2} className="uppercase" {...register("defaultCountry")} />
          </FormField>
          <div className="flex items-center justify-between gap-4 rounded-lg border p-4 sm:col-span-2">
            <div>
              <p className="text-sm font-medium">Add an opt-out line to email footers</p>
              <p className="text-xs text-muted-foreground">Appended to every email draft you copy or open in Gmail.</p>
            </div>
            <Controller
              control={control}
              name="optOutFooterEnabled"
              render={({ field }) => (
                <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Opt-out footer" />
              )}
            />
          </div>
          {footerEnabled && (
            <FormField
              id="optOutFooterText"
              label="Opt-out text"
              error={formState.errors.optOutFooterText?.message}
              className="sm:col-span-2"
            >
              <Textarea id="optOutFooterText" rows={2} {...register("optOutFooterText")} />
            </FormField>
          )}
        </CardContent>
        <CardFooter className="justify-end">
          <SaveButton pending={pending} dirty={formState.isDirty} />
        </CardFooter>
      </Card>
    </form>
  );
}

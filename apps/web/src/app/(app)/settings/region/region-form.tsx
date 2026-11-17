"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { FormField } from "@/components/form-field";
import { regionSchema, type RegionInput } from "@/lib/validation/settings";
import { saveRegion } from "../actions";
import { SaveButton, toastResult } from "../save-button";

export function RegionForm({ defaults, timezones }: { defaults: RegionInput; timezones: string[] }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<z.input<typeof regionSchema>, unknown, RegionInput>({
    resolver: zodResolver(regionSchema),
    defaultValues: defaults,
  });
  const { register, formState } = form;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      if (toastResult(await saveRegion(values))) form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit}>
      <Card>
        <CardHeader>
          <CardTitle>Region</CardTitle>
          <CardDescription>Dates are shown in your timezone. Phone numbers without a country code are read as your default country.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <FormField id="timezone" label="Timezone" error={formState.errors.timezone?.message}>
            <NativeSelect id="timezone" {...register("timezone")}>
              {timezones.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="defaultCountry" label="Default country" hint="2-letter code, e.g. PK" error={formState.errors.defaultCountry?.message}>
            <Input id="defaultCountry" maxLength={2} className="max-w-24 uppercase" {...register("defaultCountry")} />
          </FormField>
        </CardContent>
        <CardFooter className="justify-end">
          <SaveButton pending={pending} dirty={formState.isDirty} />
        </CardFooter>
      </Card>
    </form>
  );
}

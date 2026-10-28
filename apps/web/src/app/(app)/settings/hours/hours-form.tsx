"use client";

import { useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { FormField } from "@/components/form-field";
import { hoursSchema, type HoursInput } from "@/lib/validation/settings";
import { cn } from "@/lib/utils";
import { saveHours } from "../actions";
import { SaveButton, toastResult } from "../save-button";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOURS = Array.from({ length: 25 }, (_, h) => h);

export function HoursForm({ defaults, timezones }: { defaults: HoursInput; timezones: string[] }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<z.input<typeof hoursSchema>, unknown, HoursInput>({
    resolver: zodResolver(hoursSchema),
    defaultValues: defaults,
  });
  const { register, formState, control } = form;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      if (toastResult(await saveHours(values))) form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit}>
      <Card>
        <CardHeader>
          <CardTitle>Working hours & timezone</CardTitle>
          <CardDescription>Follow-ups are scheduled inside your working hours. Notifications pause during quiet hours.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <FormField id="timezone" label="Timezone" error={formState.errors.timezone?.message} className="sm:col-span-2">
            <NativeSelect id="timezone" {...register("timezone")}>
              {timezones.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="workStartHour" label="Workday starts" error={formState.errors.workStartHour?.message}>
            <NativeSelect id="workStartHour" {...register("workStartHour")}>
              {HOURS.slice(0, 24).map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, "0")}:00
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="workEndHour" label="Workday ends" error={formState.errors.workEndHour?.message}>
            <NativeSelect id="workEndHour" {...register("workEndHour")}>
              {HOURS.slice(1).map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, "0")}:00
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="workDays" label="Working days" error={formState.errors.workDays?.message} className="sm:col-span-2">
            <Controller
              control={control}
              name="workDays"
              render={({ field }) => (
                <div id="workDays" className="flex flex-wrap gap-2">
                  {DAYS.map((label, day) => {
                    const on = field.value.includes(day);
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          field.onChange(on ? field.value.filter((d) => d !== day) : [...field.value, day].sort())
                        }
                        className={cn(
                          "h-9 w-12 rounded-md border text-sm font-medium",
                          on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            />
          </FormField>
          <FormField id="quietStart" label="Quiet hours start" hint="Optional, e.g. 22:00" error={formState.errors.quietStart?.message}>
            <Input id="quietStart" type="time" {...register("quietStart")} />
          </FormField>
          <FormField id="quietEnd" label="Quiet hours end" hint="Optional, e.g. 08:00" error={formState.errors.quietEnd?.message}>
            <Input id="quietEnd" type="time" {...register("quietEnd")} />
          </FormField>
        </CardContent>
        <CardFooter className="justify-end">
          <SaveButton pending={pending} dirty={formState.isDirty} />
        </CardFooter>
      </Card>
    </form>
  );
}

"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/form-field";
import { profileSchema, type ProfileInput } from "@/lib/validation/settings";
import { saveProfile } from "../actions";
import { SaveButton, toastResult } from "../save-button";

export function ProfileForm({ defaults }: { defaults: ProfileInput }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<ProfileInput>({ resolver: zodResolver(profileSchema), defaultValues: defaults });
  const { register, formState } = form;
  const err = (k: keyof ProfileInput) => formState.errors[k]?.message;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      if (toastResult(await saveProfile(values))) form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit}>
      <Card>
        <CardHeader>
          <CardTitle>About you</CardTitle>
          <CardDescription>
            The AI uses this to personalize scripts and emails. The more specific, the better the drafts.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <FormField id="myName" label="Your name" hint="Used as {my_name}" error={err("myName")}>
            <Input id="myName" {...register("myName")} />
          </FormField>
          <FormField id="businessName" label="Business / brand name" error={err("businessName")}>
            <Input id="businessName" {...register("businessName")} />
          </FormField>
          <FormField
            id="bookingLink"
            label="Booking link"
            hint="Free Cal.com or Calendly link. Used as {booking_link}"
            error={err("bookingLink")}
            className="sm:col-span-2"
          >
            <Input id="bookingLink" placeholder="https://cal.com/you/15min" {...register("bookingLink")} />
          </FormField>
          <FormField
            id="services"
            label="Services you offer"
            error={err("services")}
            className="sm:col-span-2"
          >
            <Textarea id="services" rows={3} {...register("services")} />
          </FormField>
          <FormField
            id="pastResults"
            label="Past results & case studies"
            hint="e.g. “Took a Lahore dental clinic from page 3 to #2 for ‘dentist near me’ in 4 months.”"
            error={err("pastResults")}
            className="sm:col-span-2"
          >
            <Textarea id="pastResults" rows={4} {...register("pastResults")} />
          </FormField>
          <FormField
            id="portfolioLinks"
            label="Portfolio links"
            hint="One URL per line"
            error={err("portfolioLinks")}
          >
            <Textarea id="portfolioLinks" rows={4} {...register("portfolioLinks")} />
          </FormField>
          <FormField id="signature" label="Email signature" error={err("signature")}>
            <Textarea id="signature" rows={4} {...register("signature")} />
          </FormField>
          <FormField
            id="preferredNiches"
            label="Preferred niches"
            hint="Comma-separated. Leads in these niches score higher."
            error={err("preferredNiches")}
            className="sm:col-span-2"
          >
            <Input id="preferredNiches" placeholder="Dental clinic, Real estate, Law firm" {...register("preferredNiches")} />
          </FormField>
        </CardContent>
        <CardFooter className="justify-end">
          <SaveButton pending={pending} dirty={formState.isDirty} />
        </CardFooter>
      </Card>
    </form>
  );
}

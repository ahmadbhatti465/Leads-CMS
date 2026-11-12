"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/form-field";
import { passwordSchema, type PasswordInput } from "@/lib/validation/settings";
import { changePassword } from "../actions";
import { toastResult } from "../save-button";

const EMPTY: PasswordInput = { current: "", password: "", confirm: "" };

/** `changed`: we just came back from a successful change (the action redirects here with ?password=changed). */
export function PasswordForm({ changed = false }: { changed?: boolean }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  useEffect(() => {
    if (!changed) return;
    toast.success("Password changed. Other devices have been signed out.");
    router.replace("/settings/profile", { scroll: false });
  }, [changed, router]);
  const form = useForm<PasswordInput>({ resolver: zodResolver(passwordSchema), defaultValues: EMPTY });
  const err = (k: keyof PasswordInput) => form.formState.errors[k]?.message;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      if (toastResult(await changePassword(values))) form.reset(EMPTY);
    }),
  );

  return (
    <form onSubmit={onSubmit} className="mt-6">
      <Card>
        <CardHeader>
          <CardTitle>Password</CardTitle>
          <CardDescription>Change the password you sign in with.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-3">
          <FormField id="current" label="Current password" error={err("current")}>
            <Input id="current" type="password" autoComplete="current-password" {...form.register("current")} />
          </FormField>
          <FormField id="password" label="New password (10+ characters)" error={err("password")}>
            <Input id="password" type="password" autoComplete="new-password" {...form.register("password")} />
          </FormField>
          <FormField id="confirm" label="Confirm new password" error={err("confirm")}>
            <Input id="confirm" type="password" autoComplete="new-password" {...form.register("confirm")} />
          </FormField>
        </CardContent>
        <CardFooter>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            Change password
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}

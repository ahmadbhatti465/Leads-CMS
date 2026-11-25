"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { login, setupOwner } from "./actions";

type Field = { name: string; label: string; type?: string; autoComplete?: string };

const FIELDS: Record<"login" | "setup", Field[]> = {
  login: [
    { name: "email", label: "Email", type: "email", autoComplete: "email" },
    { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
  ],
  setup: [
    { name: "name", label: "Your name", autoComplete: "name" },
    { name: "email", label: "Email", type: "email", autoComplete: "email" },
    { name: "password", label: "Password (10+ characters)", type: "password", autoComplete: "new-password" },
    { name: "confirm", label: "Confirm password", type: "password", autoComplete: "new-password" },
  ],
};

const SETUP_TOKEN_FIELD: Field = { name: "setupToken", label: "Setup token (SETUP_TOKEN from your .env)", type: "password", autoComplete: "off" };

export function AuthForm({ mode, callbackUrl, needsSetupToken = false }: { mode: "login" | "setup"; callbackUrl?: string; needsSetupToken?: boolean }) {
  const [state, action, pending] = useActionState(mode === "login" ? login : setupOwner, undefined);
  const fields = needsSetupToken && mode === "setup" ? [SETUP_TOKEN_FIELD, ...FIELDS.setup] : FIELDS[mode];

  return (
    <form action={action} className="grid gap-4">
      {callbackUrl && <input type="hidden" name="callbackUrl" value={callbackUrl} />}
      {fields.map((f) => (
        <div key={f.name} className="grid gap-2">
          <Label htmlFor={f.name}>{f.label}</Label>
          <Input
            id={f.name}
            name={f.name}
            type={f.type ?? "text"}
            autoComplete={f.autoComplete}
            defaultValue={f.type === "password" ? undefined : state?.values?.[f.name]}
            required
          />
        </div>
      ))}
      {state?.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {pending && <Loader2 className="animate-spin" />}
        {mode === "login" ? "Sign in" : "Create account"}
      </Button>
    </form>
  );
}

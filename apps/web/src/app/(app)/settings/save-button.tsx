"use client";

import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "./actions";

export function SaveButton({ pending, dirty = true }: { pending: boolean; dirty?: boolean }) {
  return (
    <Button type="submit" disabled={pending || !dirty}>
      {pending && <Loader2 className="animate-spin" />}
      Save changes
    </Button>
  );
}

/** Shows a toast for a server action result; returns whether it succeeded. */
export function toastResult(result: ActionResult) {
  if (result.ok) toast.success(result.message ?? "Saved");
  else toast.error(result.error);
  return result.ok;
}

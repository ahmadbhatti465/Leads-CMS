"use client";

import { useTransition } from "react";
import { DatabaseBackup, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toastResult } from "@/lib/toast-result";
import { backupNow } from "./actions";

export function BackupButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button variant="outline" disabled={pending} onClick={() => startTransition(async () => void toastResult(await backupNow()))}>
      {pending ? <Loader2 className="animate-spin" /> : <DatabaseBackup />} Back up now
    </Button>
  );
}

"use server";

import { revalidatePath } from "next/cache";
import { fail, type ActionResult } from "@/lib/action-result";
import { runBackup } from "@/lib/backup";
import { requireUserId } from "@/lib/session";

export async function backupNow(): Promise<ActionResult> {
  await requireUserId();
  try {
    const { file, bytes, removed } = await runBackup();
    revalidatePath("/settings/data");
    return {
      ok: true,
      message: `Backup saved (${Math.max(1, Math.round(bytes / 1024))} KB): ${file.split(/[\\/]/).pop()}${removed.length ? ` · removed ${removed.length} old` : ""}`,
    };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Backup failed");
  }
}

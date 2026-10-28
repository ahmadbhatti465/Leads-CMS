import { toast } from "sonner";

/** Shows a toast for a server action result; returns whether it succeeded. */
export function toastResult(result: { ok: true; message?: string } | { ok: false; error: string }) {
  if (result.ok) {
    if (result.message) toast.success(result.message);
  } else toast.error(result.error);
  return result.ok;
}

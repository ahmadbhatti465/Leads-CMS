"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export async function copyText(text: string, label = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(label);
    return true;
  } catch {
    toast.error("Couldn't access the clipboard");
    return false;
  }
}

export function CopyButton({
  text,
  label,
  toastLabel,
  size = "sm",
  variant = "outline",
}: {
  text: string;
  label?: string;
  toastLabel?: string;
  size?: "sm" | "icon-sm";
  variant?: "outline" | "ghost";
}) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      aria-label={label ?? "Copy"}
      onClick={async () => {
        if (await copyText(text, toastLabel)) {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }
      }}
    >
      {done ? <Check /> : <Copy />}
      {size !== "icon-sm" && (label ?? "Copy")}
    </Button>
  );
}

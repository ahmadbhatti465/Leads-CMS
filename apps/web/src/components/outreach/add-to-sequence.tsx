"use client";

import { useTransition } from "react";
import Link from "next/link";
import { ListPlus, Loader2 } from "lucide-react";
import { enrollInSequence } from "@/app/(app)/sequences/actions";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toastResult } from "@/lib/toast-result";

export function AddToSequence({
  leadIds,
  sequences,
  onDone,
  size = "sm",
}: {
  leadIds: string[];
  sequences: { id: string; name: string }[];
  onDone?: () => void;
  size?: "sm" | "default";
}) {
  const [pending, startTransition] = useTransition();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size={size} variant="outline" disabled={pending || !leadIds.length}>
          {pending ? <Loader2 className="animate-spin" /> : <ListPlus />} Add to sequence
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Sequences</DropdownMenuLabel>
        {sequences.map((s) => (
          <DropdownMenuItem
            key={s.id}
            onSelect={() =>
              startTransition(async () => {
                if (toastResult(await enrollInSequence(s.id, leadIds))) onDone?.();
              })
            }
          >
            {s.name}
          </DropdownMenuItem>
        ))}
        {sequences.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No active sequences yet.</p>}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/sequences/new">New sequence…</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

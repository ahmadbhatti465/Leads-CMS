"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, Trash2, X } from "lucide-react";
import { bulkSetStage, createTag, deleteLeads, setFollowUp, setLeadTags } from "@/app/(app)/leads/actions";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { toastResult } from "@/lib/toast-result";
import { TagPill } from "./badges";

type Option = { id: string; name: string; color: string };

export function StageSelect({ leadId, stageId, stages }: { leadId: string; stageId: string | null; stages: Option[] }) {
  const [pending, startTransition] = useTransition();
  const current = stages.find((s) => s.id === stageId);
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-3 z-10 size-2 -translate-y-1/2 rounded-full" style={{ backgroundColor: current?.color ?? "#94a3b8" }} />
      <NativeSelect
        aria-label="Stage"
        wrapperClassName="w-44"
        className="pl-7"
        value={stageId ?? ""}
        disabled={pending}
        onChange={(e) => startTransition(async () => void toastResult(await bulkSetStage([leadId], e.target.value)))}
      >
        {stages.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

export function TagEditor({ leadId, selected, all }: { leadId: string; selected: Option[]; all: Option[] }) {
  const [tags, setTags] = useState(all);
  const [ids, setIds] = useState(selected.map((t) => t.id));
  const [newTag, setNewTag] = useState("");
  const [pending, startTransition] = useTransition();

  function save(next: string[]) {
    setIds(next);
    startTransition(async () => void toastResult(await setLeadTags(leadId, next)));
  }

  async function addNew() {
    const res = await createTag({ name: newTag });
    if (!res.ok) return toastResult(res);
    setTags((t) => (t.some((x) => x.id === res.data.id) ? t : [...t, res.data]));
    setNewTag("");
    if (!ids.includes(res.data.id)) save([...ids, res.data.id]);
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags
        .filter((t) => ids.includes(t.id))
        .map((t) => (
          <span key={t.id} className="group inline-flex items-center">
            <TagPill {...t} />
            <button aria-label={`Remove tag ${t.name}`} className="ml-0.5 opacity-50 hover:opacity-100" onClick={() => save(ids.filter((x) => x !== t.id))}>
              <X className="size-3" />
            </button>
          </span>
        ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Plus />} Tag
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {tags.map((t) => (
            <DropdownMenuItem
              key={t.id}
              onSelect={(e) => {
                e.preventDefault();
                save(ids.includes(t.id) ? ids.filter((x) => x !== t.id) : [...ids, t.id]);
              }}
            >
              <span className="size-2 rounded-full" style={{ backgroundColor: t.color }} />
              <span className="flex-1">{t.name}</span>
              {ids.includes(t.id) && <Check />}
            </DropdownMenuItem>
          ))}
          {tags.length > 0 && <DropdownMenuSeparator />}
          <form
            className="flex gap-1 p-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (newTag.trim()) addNew();
            }}
          >
            <Input
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="New tag"
              className="h-8"
            />
            <Button type="submit" size="icon-sm" aria-label="Create tag" disabled={!newTag.trim()}>
              <Plus />
            </Button>
          </form>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function FollowUpEditor({ leadId, value }: { leadId: string; value: string }) {
  const [date, setDate] = useState(value);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="date"
        aria-label="Next follow-up date"
        className="h-8 w-40"
        value={date}
        disabled={pending}
        onChange={(e) => {
          setDate(e.target.value);
          startTransition(async () => void toastResult(await setFollowUp(leadId, e.target.value || null)));
        }}
      />
      {date && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Clear follow-up"
          onClick={() => {
            setDate("");
            startTransition(async () => void toastResult(await setFollowUp(leadId, null)));
          }}
        >
          <X />
        </Button>
      )}
    </div>
  );
}

export function DeleteLeadButton({ leadId }: { leadId: string }) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant={armed ? "destructive" : "ghost"}
      size="sm"
      disabled={pending}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (!armed) return setArmed(true);
        startTransition(async () => {
          if (toastResult(await deleteLeads([leadId]))) router.push("/leads");
        });
      }}
    >
      <Trash2 /> {armed ? "Confirm delete" : "Delete"}
    </Button>
  );
}

"use client";

import { useState, useTransition } from "react";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { TagPill } from "@/components/leads/badges";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toastResult } from "@/lib/toast-result";
import { deleteTag, saveTag } from "../actions";

type Tag = { id: string; name: string; color: string; count: number };

const PALETTE = ["#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#a855f7", "#ec4899", "#64748b"];

function TagRow({ tag }: { tag: Tag }) {
  const [name, setName] = useState(tag.name);
  const [color, setColor] = useState(tag.color);
  const [pending, startTransition] = useTransition();
  const dirty = name !== tag.name || color !== tag.color;
  return (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <input type="color" aria-label="Tag color" value={color} onChange={(e) => setColor(e.target.value)} className="size-9 cursor-pointer rounded-md border bg-transparent p-1" />
      <Input aria-label="Tag name" value={name} onChange={(e) => setName(e.target.value)} className="w-48" />
      <TagPill name={name || "—"} color={color} />
      <span className="text-xs text-muted-foreground">{tag.count} lead(s)</span>
      <div className="ml-auto flex gap-1">
        <Button size="sm" variant="outline" disabled={!dirty || pending} onClick={() => startTransition(async () => void toastResult(await saveTag(tag.id, { name, color })))}>
          {pending ? <Loader2 className="animate-spin" /> : <Save />} Save
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={`Delete ${tag.name}`} disabled={pending} onClick={() => startTransition(async () => void toastResult(await deleteTag(tag.id)))}>
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}

export function TagsEditor({ tags }: { tags: Tag[] }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(PALETTE[6]);
  const [pending, startTransition] = useTransition();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tags</CardTitle>
        <CardDescription>Use tags to group leads (e.g. “hot”, “local-seo”, “follow up in Ramadan”).</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            startTransition(async () => {
              if (toastResult(await saveTag(null, { name, color }))) setName("");
            });
          }}
        >
          <div className="flex gap-1">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                onClick={() => setColor(c)}
                className="size-6 rounded-full ring-offset-2 ring-offset-background data-[on=true]:ring-2 data-[on=true]:ring-foreground"
                data-on={c === color}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          <Input placeholder="New tag name" value={name} onChange={(e) => setName(e.target.value)} className="w-48" />
          <Button type="submit" disabled={!name.trim() || pending}>
            <Plus /> Add tag
          </Button>
        </form>
        <div className="divide-y">
          {tags.map((t) => (
            <TagRow key={`${t.id}-${t.name}-${t.color}`} tag={t} />
          ))}
          {tags.length === 0 && <p className="py-4 text-sm text-muted-foreground">No tags yet.</p>}
        </div>
      </CardContent>
    </Card>
  );
}

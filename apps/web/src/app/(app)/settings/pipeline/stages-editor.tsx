"use client";

import { useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { toastResult } from "@/lib/toast-result";
import { saveStages } from "../actions";

type Stage = { id?: string; key?: string; name: string; color: string; isWon: boolean; isLost: boolean; leadCount: number };
type Deletion = { id: string; name: string; leadCount: number; moveTo: string };

/** Stages whose keys drive automatic stage moves when you log activity. */
const AUTOMATION_KEYS: Record<string, string> = {
  contacted: "set when you log an outbound email/call/DM/Loom",
  replied: "set when you paste a reply",
  call_booked: "set when you log a meeting",
};

export function StagesEditor({ initial }: { initial: Stage[] }) {
  const [stages, setStages] = useState(initial);
  const [deletions, setDeletions] = useState<Deletion[]>([]);
  const [pending, startTransition] = useTransition();

  const update = (i: number, patch: Partial<Stage>) => setStages((s) => s.map((st, j) => (j === i ? { ...st, ...patch } : st)));
  const move = (i: number, dir: -1 | 1) =>
    setStages((s) => {
      const next = [...s];
      [next[i], next[i + dir]] = [next[i + dir], next[i]];
      return next;
    });

  function remove(i: number) {
    const st = stages[i];
    if (st.id) {
      const fallback = stages.find((x, j) => j !== i && x.id)?.id ?? "";
      setDeletions((d) => [...d, { id: st.id!, name: st.name, leadCount: st.leadCount, moveTo: fallback }]);
    }
    setStages((s) => s.filter((_, j) => j !== i));
  }

  // Option value for a stage: its id, or "new:<index>" for unsaved stages.
  const optionValue = (st: Stage, i: number) => st.id ?? `new:${i}`;

  function save() {
    startTransition(async () => {
      const res = await saveStages({
        stages: stages.map(({ id, name, color, isWon, isLost }) => ({ id, name, color, isWon, isLost })),
        deletions: deletions.map(({ id, moveTo }) => ({ id, moveTo })),
      });
      if (toastResult(res)) setDeletions([]);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pipeline stages</CardTitle>
        <CardDescription>Rename, recolor and reorder your stages. Mark which stages count as won or lost for analytics.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        {stages.map((st, i) => (
          <div key={st.id ?? `new-${i}`} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[auto_1fr_auto_auto] sm:items-center">
            <div className="flex gap-1">
              <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={i === stages.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown />
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={`${st.name} color`}
                value={st.color}
                onChange={(e) => update(i, { color: e.target.value })}
                className="size-9 shrink-0 cursor-pointer rounded-md border bg-transparent p-1"
              />
              <div className="min-w-0 flex-1">
                <Input aria-label="Stage name" value={st.name} onChange={(e) => update(i, { name: e.target.value })} />
                <p className="mt-1 text-xs text-muted-foreground">
                  {st.leadCount} lead{st.leadCount === 1 ? "" : "s"}
                  {st.key && AUTOMATION_KEYS[st.key] ? ` · ${AUTOMATION_KEYS[st.key]}` : ""}
                </p>
              </div>
            </div>
            <NativeSelect
              aria-label="Outcome"
              wrapperClassName="sm:w-32"
              value={st.isWon ? "won" : st.isLost ? "lost" : ""}
              onChange={(e) => update(i, { isWon: e.target.value === "won", isLost: e.target.value === "lost" })}
            >
              <option value="">Open</option>
              <option value="won">Won</option>
              <option value="lost">Lost</option>
            </NativeSelect>
            <Button size="icon-sm" variant="ghost" aria-label={`Delete ${st.name}`} disabled={stages.length <= 2} onClick={() => remove(i)}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={stages.length >= 20}
          onClick={() => setStages((s) => [...s, { name: "New stage", color: "#64748b", isWon: false, isLost: false, leadCount: 0 }])}
        >
          <Plus /> Add stage
        </Button>

        {deletions.filter((d) => d.leadCount > 0).length > 0 && (
          <div className="mt-2 grid gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
            <p className="text-sm font-medium">Where should leads in deleted stages go?</p>
            {deletions
              .filter((d) => d.leadCount > 0)
              .map((d) => (
                <div key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    {d.leadCount} lead(s) in <strong>{d.name}</strong> →
                  </span>
                  <NativeSelect
                    wrapperClassName="w-48"
                    value={d.moveTo}
                    onChange={(e) => setDeletions((all) => all.map((x) => (x.id === d.id ? { ...x, moveTo: e.target.value } : x)))}
                  >
                    {stages.map((st, i) => (
                      <option key={optionValue(st, i)} value={optionValue(st, i)}>
                        {st.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              ))}
          </div>
        )}
      </CardContent>
      <CardFooter className="justify-end gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            setStages(initial);
            setDeletions([]);
          }}
        >
          Reset
        </Button>
        <Button onClick={save} disabled={pending}>
          {pending && <Loader2 className="animate-spin" />}
          Save pipeline
        </Button>
      </CardFooter>
    </Card>
  );
}

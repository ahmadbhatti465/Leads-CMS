"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { ScoreBadge, TagPill } from "@/components/leads/badges";
import { formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { moveLead } from "../leads/actions";

export type BoardLead = {
  id: string;
  stageId: string;
  name: string;
  subtitle: string;
  score: number;
  stageOrder: number;
  nextFollowUpAt: string | null;
  dealValue: number | null;
  tags: { id: string; name: string; color: string }[];
};

type Stage = { id: string; name: string; color: string; isWon: boolean; isLost: boolean; count: number; value: number };

function LeadCard({ lead, timezone, overlay = false }: { lead: BoardLead; timezone: string; overlay?: boolean }) {
  const overdue = lead.nextFollowUpAt && new Date(lead.nextFollowUpAt) < new Date();
  return (
    <div
      className={cn(
        "rounded-lg border bg-card p-3 text-sm shadow-xs",
        overlay && "rotate-2 cursor-grabbing shadow-lg ring-2 ring-primary/30",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link href={`/leads/${lead.id}`} className="font-medium hover:underline" onPointerDown={(e) => e.stopPropagation()}>
          {lead.name}
        </Link>
        <ScoreBadge score={lead.score} />
      </div>
      {lead.subtitle && <p className="mt-0.5 truncate text-xs text-muted-foreground">{lead.subtitle}</p>}
      {(lead.tags.length > 0 || lead.nextFollowUpAt || lead.dealValue) && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {lead.tags.slice(0, 3).map((t) => (
            <TagPill key={t.id} {...t} />
          ))}
          {lead.nextFollowUpAt && (
            <span className={cn("inline-flex items-center gap-1 text-[11px]", overdue ? "text-destructive" : "text-muted-foreground")}>
              <CalendarClock className="size-3" />
              {formatDate(lead.nextFollowUpAt, timezone).replace(/ \d{4}$/, "")}
            </span>
          )}
          {lead.dealValue ? <span className="ml-auto text-[11px] font-medium">${lead.dealValue.toLocaleString()}</span> : null}
        </div>
      )}
    </div>
  );
}

function SortableCard({ lead, timezone }: { lead: BoardLead; timezone: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: lead.id, data: { type: "lead" } });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("cursor-grab touch-manipulation", isDragging && "opacity-40")}
      {...attributes}
      {...listeners}
      aria-roledescription="Draggable lead"
    >
      <LeadCard lead={lead} timezone={timezone} />
    </div>
  );
}

function Column({ stage, leads, timezone }: { stage: Stage; leads: BoardLead[]; timezone: string }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id, data: { type: "stage" } });
  return (
    <section className="flex w-72 shrink-0 flex-col rounded-xl bg-muted/50" aria-label={stage.name}>
      <header className="flex items-center gap-2 px-3 pt-3 pb-2">
        <span className="size-2.5 rounded-full" style={{ backgroundColor: stage.color }} />
        <h2 className="text-sm font-semibold">{stage.name}</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{stage.count}</span>
        {stage.value > 0 && <span className="ml-auto text-xs font-medium tabular-nums">${stage.value.toLocaleString()}</span>}
      </header>
      <SortableContext items={leads.map((l) => l.id)} strategy={verticalListSortingStrategy}>
        <div
          ref={setNodeRef}
          className={cn("flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto p-2 transition-colors", isOver && "bg-primary/5")}
        >
          {leads.map((l) => (
            <SortableCard key={l.id} lead={l} timezone={timezone} />
          ))}
          {leads.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">Drop leads here</p>}
          {stage.count > leads.length && (
            <Link href={`/leads?stage=${stage.id}`} className="py-1 text-center text-xs text-primary hover:underline">
              +{stage.count - leads.length} more in list view
            </Link>
          )}
        </div>
      </SortableContext>
    </section>
  );
}

export function KanbanBoard({
  stages: initialStages,
  initialLeads,
  timezone,
}: {
  stages: Stage[];
  initialLeads: BoardLead[];
  timezone: string;
}) {
  const [leads, setLeads] = useState(initialLeads);
  const [stages, setStages] = useState(initialStages);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dragFrom, setDragFrom] = useState<string | null>(null);

  // Re-sync when the server sends fresh data (e.g. after router.refresh()).
  const [lastInitial, setLastInitial] = useState(initialLeads);
  if (initialLeads !== lastInitial) {
    setLastInitial(initialLeads);
    setLeads(initialLeads);
    setStages(initialStages);
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const byStage = useMemo(() => {
    const map = new Map<string, BoardLead[]>(stages.map((s) => [s.id, []]));
    for (const l of leads) map.get(l.stageId)?.push(l);
    return map;
  }, [leads, stages]);

  const stageOf = (id: string) => (stages.some((s) => s.id === id) ? id : leads.find((l) => l.id === id)?.stageId);
  const active = leads.find((l) => l.id === activeId);

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
    setDragFrom(leads.find((l) => l.id === e.active.id)?.stageId ?? null);
  }

  /** Moves the card across columns while dragging so the drop position previews live. */
  function onDragOver(e: DragOverEvent) {
    const { active, over } = e;
    if (!over) return;
    const from = stageOf(String(active.id));
    const to = stageOf(String(over.id));
    if (!from || !to || from === to) return;
    setLeads((prev) => {
      const moving = prev.find((l) => l.id === active.id)!;
      const rest = prev.filter((l) => l.id !== active.id);
      const target = rest.filter((l) => l.stageId === to);
      const overIndex = target.findIndex((l) => l.id === over.id);
      const insertBefore = overIndex >= 0 ? target[overIndex] : undefined;
      const idx = insertBefore ? rest.indexOf(insertBefore) : rest.length;
      return [...rest.slice(0, idx), { ...moving, stageId: to }, ...rest.slice(idx)];
    });
  }

  async function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    setActiveId(null);
    if (!over) {
      setLeads(initialLeads);
      return;
    }
    const id = String(active.id);
    const stageId = stageOf(String(over.id))!;

    // Final ordering within the destination column.
    let column = leads.filter((l) => l.stageId === stageId);
    const oldIndex = column.findIndex((l) => l.id === id);
    const overIndex = column.findIndex((l) => l.id === over.id);
    if (overIndex >= 0 && oldIndex !== overIndex) {
      const moved = column.splice(oldIndex, 1)[0];
      column.splice(overIndex, 0, moved);
    }
    const index = column.findIndex((l) => l.id === id);
    const prev = column[index - 1]?.stageOrder ?? null;
    const next = column[index + 1]?.stageOrder ?? null;
    const newOrder = prev != null && next != null ? (prev + next) / 2 : prev != null ? prev + 1 : next != null ? next - 1 : 0;
    column = column.map((l) => (l.id === id ? { ...l, stageOrder: newOrder } : l));

    const unchanged = dragFrom === stageId && oldIndex === index;
    setLeads((all) => [...all.filter((l) => l.stageId !== stageId), ...column]);
    if (unchanged) return;

    if (dragFrom && dragFrom !== stageId) {
      setStages((s) =>
        s.map((st) => {
          const lead = leads.find((l) => l.id === id);
          const delta = lead?.dealValue ?? 0;
          if (st.id === dragFrom) return { ...st, count: st.count - 1, value: st.value - delta };
          if (st.id === stageId) return { ...st, count: st.count + 1, value: st.value + delta };
          return st;
        }),
      );
    }

    const res = await moveLead(id, stageId, prev, next);
    if (!res.ok) {
      toast.error(res.error);
      setLeads(initialLeads);
      setStages(initialStages);
    } else if (dragFrom !== stageId) {
      toast.success(`Moved to ${stages.find((s) => s.id === stageId)?.name}`);
    }
  }

  return (
    <DndContext
      // A fixed id keeps dnd-kit's accessibility ids identical on server and client (avoids hydration mismatch).
      id="pipeline-board"
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setLeads(initialLeads);
      }}
    >
      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 md:-mx-6 md:px-6" style={{ minHeight: "calc(100dvh - 12rem)" }}>
        {stages.map((s) => (
          <Column key={s.id} stage={s} leads={byStage.get(s.id) ?? []} timezone={timezone} />
        ))}
      </div>
      <DragOverlay>{active ? <LeadCard lead={active} timezone={timezone} overlay /> : null}</DragOverlay>
    </DndContext>
  );
}

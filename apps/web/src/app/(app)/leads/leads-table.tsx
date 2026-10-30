"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, Gauge, Loader2, Search, Tag, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { StageBadge, ScoreBadge, TagPill } from "@/components/leads/badges";
import { AddToSequence } from "@/components/outreach/add-to-sequence";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { downloadText } from "@/lib/download";
import { serviceLabel } from "@/lib/services";
import { formatDate, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { bulkSetStage, bulkTag, deleteLeads, requestTriage } from "./actions";

export type LeadRow = {
  id: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  websiteDomain: string | null;
  niche: string | null;
  country: string | null;
  city: string | null;
  score: number;
  scoreReason: string | null;
  needs: string[];
  lastContactedAt: string | null;
  nextFollowUpAt: string | null;
  createdAt: string;
  stage: { id: string; name: string; color: string } | null;
  tags: { id: string; name: string; color: string }[];
};

type Option = { id: string; name: string; color: string };

function useQueryState() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  function set(updates: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(updates)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in updates)) next.delete("page");
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  }
  return { params, set, pending };
}

function SortHeader({ label, field }: { label: string; field: string }) {
  const { params, set } = useQueryState();
  const active = params.get("sort") === field;
  const dir = params.get("dir");
  const Icon = !active ? ArrowUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      className="inline-flex items-center gap-1 hover:text-foreground"
      onClick={() => set({ sort: field, dir: active && dir === "desc" ? "asc" : "desc" })}
    >
      {label} <Icon className={cn("size-3.5", !active && "opacity-40")} />
    </button>
  );
}

export function LeadsTable({
  rows,
  total,
  page,
  pageSize,
  timezone,
  stages,
  tags,
  niches,
  services,
  countries,
  sequences,
}: {
  rows: LeadRow[];
  total: number;
  page: number;
  pageSize: number;
  timezone: string;
  stages: Option[];
  tags: Option[];
  niches: string[];
  services: readonly { key: string; label: string }[];
  countries: string[];
  sequences: { id: string; name: string }[];
}) {
  const { params, set, pending } = useQueryState();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [busy, setBusy] = useState(false);

  // Debounced search.
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get("q") ?? "") !== q) set({ q: q || null });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  // Clear selection whenever the visible rows change.
  const rowKey = rows.map((r) => r.id).join();
  const [lastKey, setLastKey] = useState(rowKey);
  if (rowKey !== lastKey) {
    setLastKey(rowKey);
    setSelection({});
  }

  const columns = useMemo<ColumnDef<LeadRow>[]>(
    () => [
      {
        id: "select",
        header: ({ table }) => (
          <Checkbox
            aria-label="Select all"
            checked={table.getIsAllRowsSelected() ? true : table.getIsSomeRowsSelected() ? "indeterminate" : false}
            onCheckedChange={(v) => table.toggleAllRowsSelected(!!v)}
          />
        ),
        cell: ({ row }) => (
          <Checkbox aria-label={`Select ${row.original.name}`} checked={row.getIsSelected()} onCheckedChange={(v) => row.toggleSelected(!!v)} />
        ),
      },
      {
        id: "name",
        header: () => <SortHeader label="Lead" field="name" />,
        cell: ({ row: { original: l } }) => (
          <div className="min-w-48">
            <Link href={`/leads/${l.id}`} className="font-medium hover:underline">
              {l.name}
            </Link>
            <div className="truncate text-xs text-muted-foreground">
              {[l.company !== l.name ? l.company : null, l.websiteDomain].filter(Boolean).join(" · ") || l.email || l.phone}
            </div>
            {l.tags.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {l.tags.map((t) => (
                  <TagPill key={t.id} {...t} />
                ))}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "stage",
        header: "Stage",
        cell: ({ row: { original: l } }) => (l.stage ? <StageBadge {...l.stage} /> : <span className="text-muted-foreground">—</span>),
      },
      {
        id: "score",
        header: () => <SortHeader label="Score" field="score" />,
        cell: ({ row: { original: l } }) => (
          <div className="min-w-24">
            <ScoreBadge score={l.score} reason={l.scoreReason} />
            {l.needs.length > 0 && (
              <div className="mt-1 max-w-40 truncate text-xs text-muted-foreground" title={l.needs.map(serviceLabel).join(", ")}>
                Needs {l.needs.map(serviceLabel).join(", ")}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "niche",
        header: () => <SortHeader label="Niche" field="niche" />,
        cell: ({ row: { original: l } }) => (
          <div className="min-w-28">
            <div>{l.niche ?? "—"}</div>
            <div className="text-xs text-muted-foreground">{[l.city, l.country].filter(Boolean).join(", ")}</div>
          </div>
        ),
      },
      {
        id: "lastContactedAt",
        header: () => <SortHeader label="Last contact" field="lastContactedAt" />,
        cell: ({ row: { original: l } }) => (
          <span className="whitespace-nowrap text-muted-foreground" title={formatDate(l.lastContactedAt, timezone, true)}>
            {l.lastContactedAt ? relativeTime(l.lastContactedAt) : "Never"}
          </span>
        ),
      },
      {
        id: "nextFollowUpAt",
        header: () => <SortHeader label="Follow-up" field="nextFollowUpAt" />,
        cell: ({ row: { original: l } }) => {
          if (!l.nextFollowUpAt) return <span className="text-muted-foreground">—</span>;
          const overdue = new Date(l.nextFollowUpAt) < new Date();
          return (
            <span className={cn("whitespace-nowrap", overdue && "font-medium text-destructive")}>{formatDate(l.nextFollowUpAt, timezone)}</span>
          );
        },
      },
    ],
    [timezone],
  );

  // TanStack Table opts out of React Compiler memoization; that is expected.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: (r) => r.id,
    state: { rowSelection: selection },
    onRowSelectionChange: setSelection,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
  });

  const selectedIds = Object.keys(selection).filter((k) => selection[k]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const activeFilters = ["q", "stage", "tag", "niche", "country", "need", "minScore", "contacted", "followUp"].filter((k) => params.get(k));

  async function runBulk(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    setBusy(true);
    try {
      const res = await fn();
      if (res.ok) {
        toast.success(res.message ?? "Done");
        setSelection({});
      } else toast.error(res.error);
    } finally {
      setBusy(false);
    }
  }

  async function exportSelected() {
    setBusy(true);
    try {
      const res = await fetch("/api/leads/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      if (!res.ok) throw new Error();
      downloadText(`leadflow-selected-${selectedIds.length}.csv`, (await res.text()).replace(/^﻿/, ""));
    } catch {
      toast.error("Export failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      {/* Filters */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-10">
        <div className="relative sm:col-span-2 lg:col-span-4 xl:col-span-2">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, company, email, phone…" className="pl-8" aria-label="Search leads" />
        </div>
        <NativeSelect aria-label="Stage" value={params.get("stage") ?? ""} onChange={(e) => set({ stage: e.target.value || null })}>
          <option value="">All stages</option>
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Tag" value={params.get("tag") ?? ""} onChange={(e) => set({ tag: e.target.value || null })}>
          <option value="">All tags</option>
          {tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Niche" value={params.get("niche") ?? ""} onChange={(e) => set({ niche: e.target.value || null })}>
          <option value="">All niches</option>
          {niches.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Country" value={params.get("country") ?? ""} onChange={(e) => set({ country: e.target.value || null })}>
          <option value="">All countries</option>
          {countries.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Needs service" value={params.get("need") ?? ""} onChange={(e) => set({ need: e.target.value || null })}>
          <option value="">Any service need</option>
          {services.map((sv) => (
            <option key={sv.key} value={sv.key}>
              Needs {sv.label}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Last contacted" value={params.get("contacted") ?? ""} onChange={(e) => set({ contacted: e.target.value || null })}>
          <option value="">Any contact date</option>
          <option value="7d">Contacted last 7 days</option>
          <option value="30d">Contacted last 30 days</option>
          <option value="stale">Not contacted in 30+ days</option>
          <option value="never">Never contacted</option>
        </NativeSelect>
        <NativeSelect aria-label="Follow-up" value={params.get("followUp") ?? ""} onChange={(e) => set({ followUp: e.target.value || null })}>
          <option value="">Any follow-up</option>
          <option value="overdue">Overdue</option>
          <option value="today">Due today</option>
          <option value="week">Due this week</option>
          <option value="none">No follow-up set</option>
        </NativeSelect>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect
          aria-label="Minimum score"
          value={params.get("minScore") ?? ""}
          onChange={(e) => set({ minScore: e.target.value || null })}
          wrapperClassName="w-40"
        >
          <option value="">Any score</option>
          <option value="40">Score 40+</option>
          <option value="60">Score 60+</option>
          <option value="80">Score 80+</option>
        </NativeSelect>
        {activeFilters.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQ("");
              set(Object.fromEntries(activeFilters.map((k) => [k, null])));
            }}
          >
            <X /> Clear filters
          </Button>
        )}
        {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        <div className="ml-auto">
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/leads/export?${params.toString()}`}>
              <Download /> Export {activeFilters.length ? "filtered" : "all"}
            </a>
          </Button>
        </div>
      </div>

      {/* Bulk actions */}
      {selectedIds.length > 0 && (
        <div className="sticky top-16 z-20 flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2 shadow-sm">
          <span className="px-2 text-sm font-medium">{selectedIds.length} selected</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={busy}>
                Change stage
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {stages.map((s) => (
                <DropdownMenuItem key={s.id} onSelect={() => runBulk(() => bulkSetStage(selectedIds, s.id))}>
                  <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} /> {s.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={busy || !tags.length}>
                <Tag /> Tag
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>Add tag</DropdownMenuLabel>
              {tags.map((t) => (
                <DropdownMenuItem key={`add-${t.id}`} onSelect={() => runBulk(() => bulkTag(selectedIds, t.id, "add"))}>
                  <span className="size-2 rounded-full" style={{ backgroundColor: t.color }} /> {t.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Remove tag</DropdownMenuLabel>
              {tags.map((t) => (
                <DropdownMenuItem key={`rm-${t.id}`} onSelect={() => runBulk(() => bulkTag(selectedIds, t.id, "remove"))}>
                  <span className="size-2 rounded-full" style={{ backgroundColor: t.color }} /> {t.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <AddToSequence leadIds={selectedIds} sequences={sequences} onDone={() => setSelection({})} />
          <Button size="sm" variant="outline" onClick={() => runBulk(() => requestTriage(selectedIds))} disabled={busy} title="Free website check by the background worker">
            <Gauge /> Quick audit
          </Button>
          <Button size="sm" variant="outline" onClick={exportSelected} disabled={busy}>
            <Download /> Export
          </Button>
          <DeleteButton count={selectedIds.length} disabled={busy} onConfirm={() => runBulk(() => deleteLeads(selectedIds))} />
          <Button size="sm" variant="ghost" onClick={() => setSelection({})}>
            Cancel
          </Button>
        </div>
      )}

      {/* Table */}
      <div className={cn("overflow-x-auto rounded-lg border transition-opacity", pending && "opacity-60")}>
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => (
                  <th key={h.id} className={cn("p-3 font-medium", h.id === "select" && "w-10")}>
                    {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y">
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id} data-state={row.getIsSelected() ? "selected" : undefined} className="hover:bg-muted/40 data-[state=selected]:bg-primary/5">
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="p-3 align-top">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length} className="p-10 text-center text-muted-foreground">
                  {activeFilters.length ? (
                    "No leads match these filters."
                  ) : (
                    <>
                      No leads yet.{" "}
                      <Link href="/leads/import" className="font-medium text-primary hover:underline">
                        Import a CSV
                      </Link>{" "}
                      or{" "}
                      <Link href="/leads/new" className="font-medium text-primary hover:underline">
                        add one manually
                      </Link>
                      .
                    </>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
          </span>
          <div className="flex gap-1">
            <Button variant="outline" size="icon-sm" aria-label="Previous page" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>
              <ChevronLeft />
            </Button>
            <Button variant="outline" size="icon-sm" aria-label="Next page" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Two-step delete button (no browser confirm() dialogs). */
function DeleteButton({ count, disabled, onConfirm }: { count: number; disabled?: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button
      size="sm"
      variant={armed ? "destructive" : "outline"}
      disabled={disabled}
      onClick={() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))}
    >
      <Trash2 /> {armed ? `Confirm delete ${count}` : "Delete"}
    </Button>
  );
}

"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Save, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { downloadText } from "@/lib/download";
import { LEAD_FIELDS, guessMapping, type ColumnMapping, type MappingTarget } from "@/lib/leads/fields";
import { dedupeKeys, findDuplicates, mapRow, toCsv, type DuplicateMatch, type RowResult } from "@/lib/leads/import";
import { parseLeadFile, type ParsedFile } from "@/lib/leads/parse-file";
import { cn } from "@/lib/utils";
import { deletePreset, findExistingMatches, finishImport, importChunk, savePreset, startImport } from "./actions";

type Preset = { id: string; name: string; mapping: Record<string, string> };
type Decision = "create" | "merge" | "skip";
type Step = "upload" | "map" | "review" | "importing" | "done";
type Summary = { imported: number; merged: number; skipped: number; failed: { row: number; error: string }[] };

const CHUNK = 200;
const STEPS: { key: Step; label: string }[] = [
  { key: "upload", label: "Upload" },
  { key: "map", label: "Map columns" },
  { key: "review", label: "Review" },
  { key: "done", label: "Done" },
];

const REASON_LABEL = { email: "email", phone: "phone", domain: "website" } as const;

export function ImportWizard({
  defaultCountry,
  customFields,
  presets: initialPresets,
  stages,
  tags,
}: {
  defaultCountry: string;
  customFields: { key: string; label: string }[];
  presets: Preset[];
  stages: { id: string; name: string }[];
  tags: { id: string; name: string; color: string }[];
}) {
  const [step, setStep] = useState<Step>("upload");
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [presets, setPresets] = useState(initialPresets);
  const [presetName, setPresetName] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<RowResult[]>([]);
  const [dups, setDups] = useState<Map<number, DuplicateMatch>>(new Map());
  const [decisions, setDecisions] = useState<Record<number, Decision>>({});
  const [stageId, setStageId] = useState(stages[0]?.id ?? "");
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const customKeys = customFields.map((c) => c.key);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const data = await parseLeadFile(file);
      if (!data.rows.length) throw new Error("No data rows found below the header row.");
      setParsed(data);
      setFileName(file.name);
      setMapping(guessMapping(data.headers, customKeys));
      setStep("map");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't read that file");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function applyPreset(id: string) {
    const preset = presets.find((p) => p.id === id);
    if (!preset || !parsed) return;
    // Only apply columns that exist in this file; leave the rest as guessed.
    setMapping((m) => {
      const next = { ...m };
      for (const h of parsed.headers) if (h in preset.mapping) next[h] = preset.mapping[h] as MappingTarget;
      return next;
    });
    toast.success(`Applied preset "${preset.name}"`);
  }

  async function onSavePreset() {
    const res = await savePreset(presetName, mapping);
    if (!res.ok) return toast.error(res.error);
    setPresets((p) => [...p.filter((x) => x.name !== presetName.trim()), { id: res.data.id, name: presetName.trim(), mapping }]);
    setPresetName("");
    toast.success("Preset saved");
  }

  async function onDeletePreset(id: string) {
    const res = await deletePreset(id);
    if (res.ok) setPresets((p) => p.filter((x) => x.id !== id));
  }

  const mappedFields = new Set(Object.values(mapping).filter(Boolean));
  const hasIdentity = ["name", "company", "email", "phone", "website"].some((f) => mappedFields.has(f as MappingTarget));

  async function analyze() {
    if (!parsed) return;
    setBusy(true);
    try {
      const rows = parsed.rows.map((r, i) => mapRow(r, mapping, i + 1, defaultCountry));
      const emails = new Set<string>();
      const phones = new Set<string>();
      const domains = new Set<string>();
      for (const r of rows) {
        if (!r.draft) continue;
        for (const [reason, value] of dedupeKeys(r.draft)) {
          (reason === "email" ? emails : reason === "phone" ? phones : domains).add(value);
        }
      }
      const existing = await findExistingMatches({ emails: [...emails], phones: [...phones], domains: [...domains] });
      const found = findDuplicates(rows, existing);
      const initial: Record<number, Decision> = {};
      for (const r of rows) if (r.draft) initial[r.row] = found.has(r.row) ? "skip" : "create";
      setResults(rows);
      setDups(found);
      setDecisions(initial);
      setStep("review");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't analyze the file");
    } finally {
      setBusy(false);
    }
  }

  const stats = useMemo(() => {
    const valid = results.filter((r) => r.draft);
    return {
      valid: valid.length,
      invalid: results.length - valid.length,
      warnings: results.filter((r) => r.warnings.length).length,
      existing: [...dups.values()].filter((d) => d.kind === "existing").length,
      inFile: [...dups.values()].filter((d) => d.kind === "in-file").length,
      willCreate: valid.filter((r) => decisions[r.row] === "create").length,
      willMerge: valid.filter((r) => decisions[r.row] === "merge").length,
    };
  }, [results, dups, decisions]);

  function setAllDuplicates(decision: Decision) {
    setDecisions((d) => {
      const next = { ...d };
      for (const [row, match] of dups) next[row] = decision === "merge" && match.kind !== "existing" ? "skip" : decision;
      return next;
    });
  }

  async function runImport() {
    setStep("importing");
    setProgress(0);
    const items = results
      .filter((r) => r.draft)
      .map((r) => {
        const match = dups.get(r.row);
        return {
          row: r.row,
          draft: r.draft!,
          action: decisions[r.row] ?? "skip",
          mergeInto: match?.kind === "existing" ? match.leadId : null,
        };
      });
    const total: Summary = { imported: 0, merged: 0, skipped: 0, failed: [] };
    const start = await startImport(fileName, mapping, results.length).catch(() => null);
    if (!start?.ok) {
      toast.error(start?.error ?? "Couldn't start the import. Try again.");
      setStep("review");
      return;
    }
    for (let i = 0; i < items.length; i += CHUNK) {
      const chunk = items.slice(i, i + CHUNK);
      // A failed request (server restart, lost connection) marks only this chunk as failed.
      const res = await importChunk({ jobId: start.data.jobId, stageId: stageId || null, tagIds, items: chunk }).catch(() => null);
      if (!res?.ok) {
        const error = res?.error ?? "Request failed";
        total.failed.push(...chunk.filter((it) => it.action !== "skip").map((it) => ({ row: it.row, error })));
        total.skipped += chunk.filter((it) => it.action === "skip").length;
      } else {
        total.imported += res.data.imported;
        total.merged += res.data.merged;
        total.skipped += res.data.skipped;
        total.failed.push(...res.data.failed);
      }
      setProgress(Math.min(100, Math.round(((i + CHUNK) / Math.max(items.length, 1)) * 100)));
    }
    const rowErrors = results.filter((r) => !r.draft).map((r) => ({ row: r.row, error: r.errors.join("; ") }));
    await finishImport(start.data.jobId, [...rowErrors, ...total.failed]).catch(() => null);
    setSummary(total);
    setStep("done");
  }

  function downloadErrors() {
    if (!parsed) return;
    const failedByRow = new Map(summary?.failed.map((f) => [f.row, f.error]) ?? []);
    const problemRows = results.filter((r) => r.errors.length || r.warnings.length || failedByRow.has(r.row));
    const header = ["Row", "Status", "Problem", ...parsed.headers];
    const body = problemRows.map((r) => {
      const status = !r.draft || failedByRow.has(r.row) ? "Not imported" : "Imported (field dropped)";
      const problem = [...r.errors, ...r.warnings, failedByRow.get(r.row)].filter(Boolean).join("; ");
      return [r.row + 1, status, problem, ...parsed.headers.map((h) => parsed.rows[r.row - 1][h])];
    });
    downloadText(`${fileName.replace(/\.[^.]+$/, "")}-errors.csv`, toCsv([header, ...body]));
  }

  const stepIndex = STEPS.findIndex((s) => s.key === (step === "importing" ? "review" : step));

  return (
    <div className="grid gap-6">
      <ol className="flex flex-wrap gap-2 text-sm">
        {STEPS.map((s, i) => (
          <li
            key={s.key}
            className={cn(
              "flex items-center gap-2 rounded-full border px-3 py-1",
              i === stepIndex && "border-primary bg-primary/10 text-primary",
              i < stepIndex && "text-muted-foreground",
            )}
          >
            <span className="font-medium tabular-nums">{i + 1}</span> {s.label}
          </li>
        ))}
      </ol>

      {step === "upload" && (
        <Card>
          <CardContent>
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onFile(e.dataTransfer.files[0]);
              }}
              className="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-10 text-center hover:bg-accent/40"
            >
              {busy ? <Loader2 className="size-8 animate-spin text-muted-foreground" /> : <Upload className="size-8 text-muted-foreground" />}
              <div>
                <p className="font-medium">Drop a CSV or Excel file here, or click to choose</p>
                <p className="text-sm text-muted-foreground">.csv, .xlsx — up to 20,000 rows. The file is read in your browser.</p>
              </div>
              <input
                ref={inputRef}
                type="file"
                accept=".csv,.tsv,.txt,.xlsx,.xls,.ods,text/csv"
                className="sr-only"
                onChange={(e) => onFile(e.target.files?.[0])}
              />
            </label>
          </CardContent>
        </Card>
      )}

      {step === "map" && parsed && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileSpreadsheet className="size-4" /> {fileName}
            </CardTitle>
            <CardDescription>
              {parsed.rows.length} rows. Match each column to a LeadFlow field — we guessed what we could.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              {presets.length > 0 && (
                <div className="grid gap-1.5 sm:w-64">
                  <span className="text-xs font-medium text-muted-foreground">Apply a saved preset</span>
                  <NativeSelect defaultValue="" onChange={(e) => e.target.value && applyPreset(e.target.value)}>
                    <option value="">Choose preset…</option>
                    {presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
              <div className="flex flex-1 gap-2">
                <Input placeholder="Save this mapping as…" value={presetName} onChange={(e) => setPresetName(e.target.value)} className="sm:max-w-56" />
                <Button variant="outline" onClick={onSavePreset} disabled={!presetName.trim()}>
                  <Save /> Save preset
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="p-2.5 font-medium">Your column</th>
                    <th className="p-2.5 font-medium">Maps to</th>
                    <th className="p-2.5 font-medium">Sample values</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {parsed.headers.map((h) => (
                    <tr key={h}>
                      <td className="p-2.5 font-medium whitespace-nowrap">{h}</td>
                      <td className="w-56 min-w-48 p-2.5">
                        <NativeSelect
                          aria-label={`Map ${h}`}
                          value={mapping[h] ?? ""}
                          onChange={(e) => setMapping((m) => ({ ...m, [h]: e.target.value as MappingTarget }))}
                        >
                          <option value="">— Don&apos;t import —</option>
                          <optgroup label="Lead fields">
                            {LEAD_FIELDS.map((f) => (
                              <option key={f.key} value={f.key} disabled={mapping[h] !== f.key && mappedFields.has(f.key)}>
                                {f.label}
                              </option>
                            ))}
                          </optgroup>
                          {customFields.length > 0 && (
                            <optgroup label="Custom fields">
                              {customFields.map((c) => (
                                <option key={c.key} value={`custom:${c.key}`}>
                                  {c.label}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </NativeSelect>
                      </td>
                      <td className="max-w-xs truncate p-2.5 text-muted-foreground">
                        {parsed.rows
                          .slice(0, 3)
                          .map((r) => r[h])
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!hasIdentity && (
              <p className="flex items-center gap-2 text-sm text-destructive">
                <AlertTriangle className="size-4" /> Map at least one of: Name, Company, Email, Phone or Website.
              </p>
            )}
            {customFields.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Need extra columns (e.g. budget, rating)? Create them in{" "}
                <Link href="/settings/fields" className="underline">
                  Settings → Custom fields
                </Link>{" "}
                first.
              </p>
            )}
          </CardContent>
          <CardFooter className="justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep("upload")}>
              Back
            </Button>
            <Button onClick={analyze} disabled={!hasIdentity || busy}>
              {busy && <Loader2 className="animate-spin" />}
              Check for duplicates
            </Button>
          </CardFooter>
        </Card>
      )}

      {(step === "review" || step === "importing") && (
        <Card>
          <CardHeader>
            <CardTitle>Review</CardTitle>
            <CardDescription>Nothing has been saved yet.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Ready to import" value={stats.willCreate} tone="success" />
              <Stat label="Will merge" value={stats.willMerge} />
              <Stat label="Duplicates found" value={stats.existing + stats.inFile} tone={stats.existing + stats.inFile ? "warning" : undefined} />
              <Stat label="Invalid rows" value={stats.invalid} tone={stats.invalid ? "destructive" : undefined} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">Put new leads in stage</span>
                <NativeSelect value={stageId} onChange={(e) => setStageId(e.target.value)}>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              {tags.length > 0 && (
                <div className="grid gap-1.5">
                  <span className="text-sm font-medium">Tag imported leads</span>
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((t) => {
                      const on = tagIds.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setTagIds((ids) => (on ? ids.filter((x) => x !== t.id) : [...ids, t.id]))}
                          className={cn("rounded-full border px-2.5 py-1 text-xs", on ? "border-transparent text-white" : "hover:bg-accent")}
                          style={on ? { backgroundColor: t.color } : undefined}
                        >
                          {t.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {dups.size > 0 && (
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">Duplicates</p>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => setAllDuplicates("skip")}>
                      Skip all
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setAllDuplicates("merge")}>
                      Merge all
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setAllDuplicates("create")}>
                      Create all anyway
                    </Button>
                  </div>
                </div>
                <div className="max-h-96 overflow-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="p-2 font-medium">Row</th>
                        <th className="p-2 font-medium">In file</th>
                        <th className="p-2 font-medium">Matches</th>
                        <th className="p-2 font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {[...dups.entries()].slice(0, 300).map(([row, match]) => {
                        const r = results[row - 1];
                        return (
                          <tr key={row}>
                            <td className="p-2 tabular-nums text-muted-foreground">{row + 1}</td>
                            <td className="p-2">
                              <div className="font-medium">{r.draft?.name}</div>
                              <div className="text-xs text-muted-foreground">{r.draft?.email ?? r.draft?.phone ?? r.draft?.websiteDomain}</div>
                            </td>
                            <td className="p-2">
                              {match.kind === "existing" ? (
                                <Link href={`/leads/${match.leadId}`} target="_blank" className="font-medium hover:underline">
                                  {match.leadName}
                                </Link>
                              ) : (
                                <span>Row {match.row + 1} of this file</span>
                              )}
                              <div className="text-xs text-muted-foreground">
                                same {match.reasons.map((x) => REASON_LABEL[x]).join(" & ")}
                              </div>
                            </td>
                            <td className="w-36 p-2">
                              <NativeSelect
                                aria-label={`Action for row ${row + 1}`}
                                value={decisions[row]}
                                onChange={(e) => setDecisions((d) => ({ ...d, [row]: e.target.value as Decision }))}
                              >
                                <option value="skip">Skip</option>
                                {match.kind === "existing" && <option value="merge">Merge</option>}
                                <option value="create">Create anyway</option>
                              </NativeSelect>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {dups.size > 300 && (
                  <p className="text-xs text-muted-foreground">Showing 300 of {dups.size}. Use the buttons above to set all.</p>
                )}
                <p className="text-xs text-muted-foreground">
                  Merge fills in missing fields on the existing lead and appends notes — it never overwrites what you have.
                </p>
              </div>
            )}

            {(stats.invalid > 0 || stats.warnings > 0) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="size-4 text-amber-600" />
                  {stats.invalid} row(s) can&apos;t be imported and {stats.warnings} row(s) have fields that will be dropped.
                </span>
                <Button size="sm" variant="outline" onClick={downloadErrors}>
                  <Download /> Error report
                </Button>
              </div>
            )}

            {step === "importing" && (
              <div className="grid gap-2">
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
                </div>
                <p className="text-sm text-muted-foreground">Importing… {progress}%</p>
              </div>
            )}
          </CardContent>
          <CardFooter className="justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep("map")} disabled={step === "importing"}>
              Back
            </Button>
            <Button onClick={runImport} disabled={step === "importing" || stats.willCreate + stats.willMerge === 0}>
              {step === "importing" && <Loader2 className="animate-spin" />}
              Import {stats.willCreate + stats.willMerge} lead{stats.willCreate + stats.willMerge === 1 ? "" : "s"}
            </Button>
          </CardFooter>
        </Card>
      )}

      {step === "done" && summary && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5 text-success" /> Import finished
            </CardTitle>
            <CardDescription>{fileName}</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Imported" value={summary.imported} tone="success" />
            <Stat label="Merged" value={summary.merged} />
            <Stat label="Duplicates skipped" value={summary.skipped} />
            <Stat label="Errors" value={summary.failed.length + stats.invalid} tone={summary.failed.length + stats.invalid ? "destructive" : undefined} />
          </CardContent>
          <CardFooter className="flex-wrap gap-2">
            <Button asChild>
              <Link href="/leads">View leads</Link>
            </Button>
            {(summary.failed.length > 0 || stats.invalid > 0 || stats.warnings > 0) && (
              <Button variant="outline" onClick={downloadErrors}>
                <Download /> Download error CSV
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => {
                setStep("upload");
                setParsed(null);
                setSummary(null);
              }}
            >
              Import another file
            </Button>
          </CardFooter>
        </Card>
      )}

      {step === "map" && presets.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
          Saved presets:
          {presets.map((p) => (
            <Badge key={p.id} variant="outline" className="gap-1.5">
              {p.name}
              <button aria-label={`Delete preset ${p.name}`} onClick={() => onDeletePreset(p.id)}>
                <Trash2 className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "success" | "warning" | "destructive" }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-1 text-2xl font-semibold tabular-nums",
          tone === "success" && "text-success",
          tone === "warning" && "text-amber-600 dark:text-warning",
          tone === "destructive" && "text-destructive",
        )}
      >
        {value}
      </p>
    </div>
  );
}

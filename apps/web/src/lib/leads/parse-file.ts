/** Browser-side parsing of CSV / XLSX uploads into header + row objects. */
import Papa from "papaparse";

export const MAX_ROWS = 20_000;
export const MAX_BYTES = 15 * 1024 * 1024;

export type ParsedFile = { headers: string[]; rows: Record<string, string>[] };

function dedupeHeaders(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((h, i) => {
    const base = String(h ?? "").trim() || `Column ${i + 1}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base} (${n + 1})` : base;
  });
}

function fromMatrix(matrix: unknown[][]): ParsedFile {
  const nonEmpty = matrix.filter((r) => r.some((c) => String(c ?? "").trim() !== ""));
  if (!nonEmpty.length) throw new Error("The file is empty.");
  const headers = dedupeHeaders(nonEmpty[0].map((c) => String(c ?? "")));
  const body = nonEmpty.slice(1);
  if (body.length > MAX_ROWS) throw new Error(`Too many rows (${body.length}). Split the file into parts of ${MAX_ROWS} or fewer.`);
  const rows = body.map((r) => Object.fromEntries(headers.map((h, i) => [h, String(r[i] ?? "").trim()])));
  return { headers, rows };
}

export async function parseLeadFile(file: File): Promise<ParsedFile> {
  if (file.size > MAX_BYTES) throw new Error("File is larger than 15 MB.");
  const name = file.name.toLowerCase();

  if (name.endsWith(".xlsx") || name.endsWith(".xls") || name.endsWith(".ods")) {
    const XLSX = await import("xlsx"); // loaded only when needed
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) throw new Error("The workbook has no sheets.");
    return fromMatrix(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" }));
  }

  if (name.endsWith(".csv") || name.endsWith(".tsv") || name.endsWith(".txt") || file.type.includes("csv")) {
    const text = await file.text();
    const result = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: "greedy" });
    if (result.errors.length && !result.data.length) throw new Error(result.errors[0].message);
    return fromMatrix(result.data);
  }

  throw new Error("Unsupported file type. Upload a .csv or .xlsx file.");
}

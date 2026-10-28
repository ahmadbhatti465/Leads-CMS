/**
 * Pure import logic (no DB access) so it can be unit-tested:
 * mapping raw rows → lead drafts, validation, and duplicate detection.
 */
import { SOCIAL_FIELDS, type ColumnMapping, type SocialKey } from "./fields";
import {
  domainOf,
  firstNameOf,
  normalizeCountry,
  normalizeEmail,
  normalizePhone,
  normalizeUrl,
} from "./normalize";

export type SocialPlatformKey = (typeof SOCIAL_FIELDS)[SocialKey];

export type LeadDraft = {
  name: string;
  firstName: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  websiteDomain: string | null;
  country: string | null;
  city: string | null;
  niche: string | null;
  source: string | null;
  notes: string | null;
  problemFound: string | null;
  socials: Partial<Record<SocialPlatformKey, string>>;
  custom: Record<string, string>;
};

export type RowResult = {
  row: number; // 1-based data row number (header excluded)
  draft: LeadDraft | null; // null = row skipped
  errors: string[]; // fatal (row skipped)
  warnings: string[]; // field dropped, row still imported
};

const TEXT_LIMIT = 5000;
const clean = (v: unknown) => {
  const s = typeof v === "string" ? v : v == null ? "" : String(v);
  const t = s.replace(/\u0000/g, "").trim();
  return t ? t.slice(0, TEXT_LIMIT) : null;
};

export function mapRow(
  raw: Record<string, unknown>,
  mapping: ColumnMapping,
  rowNumber: number,
  defaultCountry = "PK",
): RowResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const values: Record<string, string> = {};
  const custom: Record<string, string> = {};

  for (const [column, target] of Object.entries(mapping)) {
    const v = clean(raw[column]);
    if (!target || !v) continue;
    if (target.startsWith("custom:")) custom[target.slice(7)] = v;
    else if (!values[target]) values[target] = v; // first non-empty column wins
  }

  const email = normalizeEmail(values.email);
  if (email.error) warnings.push(email.error);
  const country = normalizeCountry(values.country);
  const phone = normalizePhone(values.phone, country && country.length === 2 ? country : defaultCountry);
  if (phone.error) warnings.push(phone.error);
  const website = normalizeUrl(values.website);
  if (website.error) warnings.push(website.error);

  const socials: LeadDraft["socials"] = {};
  for (const [key, platform] of Object.entries(SOCIAL_FIELDS)) {
    if (!values[key]) continue;
    const url = normalizeUrl(values[key]);
    if (url.value) socials[platform] = url.value;
    else warnings.push(`Invalid ${platform.toLowerCase()} link "${values[key]}"`);
  }

  const company = values.company ?? null;
  const name =
    values.name ??
    (values.firstName ? values.firstName : null) ??
    company ??
    (email.value ? email.value.split("@")[0] : null) ??
    domainOf(website.value);

  if (!name && !phone.value) {
    errors.push("Row has no name, company, email, phone or website");
    return { row: rowNumber, draft: null, errors, warnings };
  }

  return {
    row: rowNumber,
    errors,
    warnings,
    draft: {
      name: name ?? phone.value!,
      firstName: values.firstName ?? firstNameOf(values.name),
      company,
      email: email.value,
      phone: phone.value,
      website: website.value,
      websiteDomain: domainOf(website.value),
      country,
      city: values.city ?? null,
      niche: values.niche ?? null,
      source: values.source ?? null,
      notes: values.notes ?? null,
      problemFound: values.problemFound ?? null,
      socials,
      custom,
    },
  };
}

// ───────────── Duplicate detection ─────────────

export type ExistingLead = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  websiteDomain: string | null;
};

export type DuplicateMatch =
  | { kind: "existing"; leadId: string; leadName: string; reasons: DupReason[] }
  | { kind: "in-file"; row: number; reasons: DupReason[] };

export type DupReason = "email" | "phone" | "domain";

/** Domains shared by many unrelated businesses must never count as a duplicate signal. */
const SHARED_DOMAINS = new Set([
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "google.com",
  "sites.google.com",
  "wixsite.com",
  "linktr.ee",
  "business.site",
  "wa.me",
  "youtube.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
]);

export function dedupeKeys(lead: Pick<LeadDraft, "email" | "phone" | "websiteDomain">) {
  const keys: [DupReason, string][] = [];
  if (lead.email) keys.push(["email", lead.email.toLowerCase()]);
  if (lead.phone) keys.push(["phone", lead.phone]);
  if (lead.websiteDomain && !SHARED_DOMAINS.has(lead.websiteDomain)) keys.push(["domain", lead.websiteDomain]);
  return keys;
}

/**
 * For each draft, finds a matching existing lead (by email, phone or website domain)
 * or an earlier row in the same file. Existing-lead matches take priority.
 */
export function findDuplicates(rows: RowResult[], existing: ExistingLead[]): Map<number, DuplicateMatch> {
  const index = new Map<string, ExistingLead>();
  for (const lead of existing) {
    for (const [reason, value] of dedupeKeys(lead)) {
      const k = `${reason}:${value}`;
      if (!index.has(k)) index.set(k, lead);
    }
  }

  const seenInFile = new Map<string, number>();
  const result = new Map<number, DuplicateMatch>();

  for (const r of rows) {
    if (!r.draft) continue;
    const keys = dedupeKeys(r.draft);

    const hits = new Map<string, { lead: ExistingLead; reasons: DupReason[] }>();
    for (const [reason, value] of keys) {
      const lead = index.get(`${reason}:${value}`);
      if (!lead) continue;
      const hit = hits.get(lead.id) ?? { lead, reasons: [] };
      hit.reasons.push(reason);
      hits.set(lead.id, hit);
    }
    if (hits.size) {
      // Pick the existing lead with the most matching signals.
      const best = [...hits.values()].sort((a, b) => b.reasons.length - a.reasons.length)[0];
      result.set(r.row, { kind: "existing", leadId: best.lead.id, leadName: best.lead.name, reasons: best.reasons });
    } else {
      const reasons: DupReason[] = [];
      let firstRow: number | undefined;
      for (const [reason, value] of keys) {
        const prev = seenInFile.get(`${reason}:${value}`);
        if (prev !== undefined) {
          reasons.push(reason);
          firstRow ??= prev;
        }
      }
      if (firstRow !== undefined) result.set(r.row, { kind: "in-file", row: firstRow, reasons });
    }

    for (const [reason, value] of keys) {
      const k = `${reason}:${value}`;
      if (!seenInFile.has(k)) seenInFile.set(k, r.row);
    }
  }
  return result;
}

// ───────────── Merging ─────────────

type MergeableLead = Omit<LeadDraft, "socials" | "custom"> & { customValues: Record<string, unknown> };

/**
 * Fills empty fields on an existing lead from the import draft. Never overwrites data
 * the user already has, except notes, which are appended.
 */
export function mergeLead(existing: MergeableLead, draft: LeadDraft) {
  const update: Partial<MergeableLead> = {};
  const fill = [
    "firstName",
    "company",
    "email",
    "phone",
    "website",
    "websiteDomain",
    "country",
    "city",
    "niche",
    "source",
    "problemFound",
  ] as const;
  for (const key of fill) {
    if (!existing[key] && draft[key]) update[key] = draft[key];
  }
  if (draft.notes && !existing.notes?.includes(draft.notes)) {
    update.notes = existing.notes ? `${existing.notes}\n\n${draft.notes}` : draft.notes;
  }
  const custom = { ...draft.custom, ...existing.customValues };
  if (Object.keys(custom).length !== Object.keys(existing.customValues).length) update.customValues = custom;
  return update;
}

/** Builds a CSV (RFC 4180 quoting) — used for error reports and exports. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    let s = v == null ? "" : String(v);
    // Neutralize spreadsheet formula injection, but leave plain numbers/phones (+92…, -5) alone.
    if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s().-]+$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(esc).join(",")).join("\r\n");
}

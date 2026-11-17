"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { col, stamp } from "@leadflow/db";
import { fail, type ActionResult } from "@/lib/action-result";
import { isId } from "@/lib/ids";
import { domainOf, normalizeEmail, normalizePhone } from "@/lib/leads/normalize";
import { getSettings, requireUserId } from "@/lib/session";

/** Turns "a@b.com", "b.com", "https://www.b.com/x" or "+92 300…" into a normalized DNC entry. */
function parseEntry(raw: string, defaultCountry: string): { kind: "EMAIL" | "DOMAIN" | "PHONE"; value: string } | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.includes("@")) {
    const email = normalizeEmail(v).value;
    return email ? { kind: "EMAIL", value: email } : null;
  }
  if (/^[+\d][\d\s().-]{5,}$/.test(v)) {
    const phone = normalizePhone(v, defaultCountry).value;
    return phone ? { kind: "PHONE", value: phone } : null;
  }
  const domain = domainOf(/^https?:\/\//i.test(v) ? v : `https://${v}`);
  return domain && domain.includes(".") ? { kind: "DOMAIN", value: domain } : null;
}

/** Adds one or many entries (one per line or comma-separated). */
export async function addDoNotContact(input: { values: string; reason?: string }): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = z.object({ values: z.string().max(50_000), reason: z.string().trim().max(200).optional() }).safeParse(input);
  if (!parsed.success) return fail("Invalid input");
  const { defaultCountry } = await getSettings(userId);
  const raw = parsed.data.values.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean);
  const entries = raw.map((r) => parseEntry(r, defaultCountry));
  const valid = entries.filter(Boolean) as NonNullable<(typeof entries)[number]>[];
  if (!valid.length) return fail("Couldn't recognise an email, domain or phone number.");
  // Drop repeats in the input and entries that are already listed.
  const listed = new Set(
    (await col.doNotContact().find({ userId, value: { $in: valid.map((e) => e.value) } }, { projection: { kind: 1, value: 1 } }).toArray()).map(
      (e) => `${e.kind}:${e.value}`,
    ),
  );
  const fresh = [...new Map(valid.map((e) => [`${e.kind}:${e.value}`, e])).entries()].filter(([k]) => !listed.has(k)).map(([, e]) => e);
  const count = fresh.length
    ? (await col.doNotContact().insertMany(fresh.map((e) => ({ ...stamp(), userId, ...e, reason: parsed.data.reason || null })))).insertedCount
    : 0;
  revalidatePath("/settings/dnc");
  const invalid = raw.length - valid.length;
  return { ok: true, message: `Added ${count}${count < valid.length ? ` (${valid.length - count} already listed)` : ""}${invalid ? ` · ${invalid} not recognised` : ""}` };
}

export async function removeDoNotContact(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(id)) return fail("Entry not found");
  await col.doNotContact().deleteOne({ _id: id, userId });
  revalidatePath("/settings/dnc");
  return { ok: true, message: "Removed" };
}

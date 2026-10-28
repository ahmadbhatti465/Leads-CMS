import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { z } from "zod";

const emailSchema = z.email();

export function normalizeEmail(raw: string | null | undefined): { value: string | null; error?: string } {
  const v = raw?.trim().toLowerCase().replace(/^mailto:/, "");
  if (!v) return { value: null };
  return emailSchema.safeParse(v).success ? { value: v } : { value: null, error: `Invalid email "${raw}"` };
}

/** Adds https:// when missing and validates the result looks like a real host. */
export function normalizeUrl(raw: string | null | undefined): { value: string | null; error?: string } {
  const v = raw?.trim();
  if (!v) return { value: null };
  const withProto = /^https?:\/\//i.test(v) ? v : `https://${v.replace(/^\/\//, "")}`;
  try {
    const url = new URL(withProto);
    if (!url.hostname.includes(".") || /\s/.test(v)) throw new Error();
    url.hash = "";
    // Keep the path (social profiles need it) but drop a lone trailing slash.
    return { value: url.toString().replace(/\/$/, "") };
  } catch {
    return { value: null, error: `Invalid URL "${raw}"` };
  }
}

export function domainOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

/** Normalizes to E.164 (+923001234567). Numbers without "+" use the default country. */
export function normalizePhone(
  raw: string | null | undefined,
  defaultCountry = "PK",
): { value: string | null; error?: string } {
  const v = raw?.trim();
  if (!v) return { value: null };
  const cleaned = v.replace(/^00/, "+");
  const parsed = parsePhoneNumberFromString(cleaned, defaultCountry.toUpperCase() as CountryCode);
  if (!parsed || !parsed.isPossible()) return { value: null, error: `Invalid phone "${raw}"` };
  return { value: parsed.number };
}

/** "Ayesha Khan" → "Ayesha". */
export function firstNameOf(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : null;
}

/** Accepts "Pakistan", "pk", "PK" → "PK" for common countries; otherwise keeps the original text. */
const COUNTRY_NAMES: Record<string, string> = {
  pakistan: "PK",
  "united states": "US",
  usa: "US",
  "united kingdom": "GB",
  uk: "GB",
  "united arab emirates": "AE",
  uae: "AE",
  canada: "CA",
  australia: "AU",
  india: "IN",
  "saudi arabia": "SA",
  germany: "DE",
  spain: "ES",
  france: "FR",
};

export function normalizeCountry(raw: string | null | undefined): string | null {
  const v = raw?.trim();
  if (!v) return null;
  if (/^[a-z]{2}$/i.test(v)) return v.toUpperCase();
  return COUNTRY_NAMES[v.toLowerCase()] ?? v;
}

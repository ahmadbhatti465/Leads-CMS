import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Extracts a bare hostname ("example.com") from a URL-ish string, or null. */
export function toDomain(url?: string | null): string | null {
  if (!url) return null;
  try {
    const withProto = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    return new URL(withProto).hostname.replace(/^www\./i, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Shows only the tail of a secret, e.g. "sk-...abcd". */
export function maskSecret(prefix: string, last4: string) {
  return `${prefix}...${last4}`;
}

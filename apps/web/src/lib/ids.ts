import { z } from "zod";

/**
 * A document id passed to a Server Action. Actions are public endpoints that accept any JSON-like
 * value, so an id must be checked to be a plain string before it reaches a query: an object such as
 * `{ $ne: null }` would otherwise act as a MongoDB operator and match other documents.
 */
export const idSchema = z.string().min(1).max(64);

export function isId(value: unknown): value is string {
  return idSchema.safeParse(value).success;
}

/** Keeps only the custom values whose key is one of the user's custom fields. */
export function pickCustomValues(values: Record<string, string>, allowedKeys: Iterable<string>): Record<string, string> {
  const allowed = new Set(allowedKeys);
  return Object.fromEntries(Object.entries(values).filter(([key]) => allowed.has(key)));
}

export type ActionResult<T = undefined> =
  | ({ ok: true; message?: string } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export function fail(error: string, fieldErrors?: Record<string, string>) {
  return { ok: false as const, error, fieldErrors };
}

export function firstIssue(error: { issues: { message: string; path: PropertyKey[] }[] }) {
  const fieldErrors: Record<string, string> = {};
  for (const i of error.issues) {
    const key = i.path.map(String).join(".");
    if (key && !fieldErrors[key]) fieldErrors[key] = i.message;
  }
  return fail(error.issues[0]?.message ?? "Invalid input", fieldErrors);
}

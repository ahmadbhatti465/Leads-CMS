/**
 * Timezone helpers without extra dependencies. All user-facing dates are interpreted in the
 * user's timezone (Settings → Working hours), regardless of where the server runs.
 */

/** Offset (ms) of `tz` from UTC at the given instant. */
function tzOffsetMs(instant: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Converts a wall-clock time in `tz` ("2026-10-28T14:30" or "2026-10-28") to a UTC Date. */
export function zonedToUtc(local: string, tz: string, defaultHour = 9): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(local.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const guess = Date.UTC(+y, +mo - 1, +d, h ? +h : defaultHour, mi ? +mi : 0);
  // Two passes handle DST transitions correctly.
  let utc = guess - tzOffsetMs(new Date(guess), tz);
  utc = guess - tzOffsetMs(new Date(utc), tz);
  return new Date(utc);
}

/** Start of the calendar day containing `instant`, in `tz`, as a UTC Date. */
export function startOfDayInTz(instant: Date, tz: string): Date {
  return zonedToUtc(toDateInput(instant, tz), tz, 0)!;
}

/** "yyyy-mm-dd" for <input type="date"> in the user's timezone. */
export function toDateInput(instant: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    instant,
  );
}

/** "yyyy-mm-ddThh:mm" for <input type="datetime-local"> in the user's timezone. */
export function toDateTimeInput(instant: Date, tz: string): string {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
    instant,
  );
  return `${toDateInput(instant, tz)}T${time}`;
}

export function formatDate(instant: Date | string | null | undefined, tz: string, withTime = false): string {
  if (!instant) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
  }).format(new Date(instant));
}

/** "in 3 days", "2 hours ago" … */
export function relativeTime(instant: Date | string, now = new Date()): string {
  const diff = new Date(instant).getTime() - now.getTime();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000_000],
    ["month", 2_592_000_000],
    ["week", 604_800_000],
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
  ];
  for (const [unit, ms] of units) {
    if (abs >= ms || unit === "minute") return rtf.format(Math.round(diff / ms), unit);
  }
  return "now";
}

/** An instant `days` from now (negative for the past). */
export function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 86_400_000);
}

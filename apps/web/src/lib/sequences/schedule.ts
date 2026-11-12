/**
 * Pure scheduling rules for sequences, reminders and quiet hours (unit-tested, no DB).
 * All wall-clock reasoning happens in the user's timezone.
 */
import { createHash } from "node:crypto";
import { zonedToUtc } from "@/lib/time";

export type WorkHours = { timezone: string; workStartHour: number; workEndHour: number; workDays: number[] };

const DAY = 86_400_000;

/** Wall-clock parts of an instant in a timezone. */
export function zonedParts(instant: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    weekday,
  };
}

function addDaysToDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Moves an instant forward into the next working window (same instant if already inside one). */
export function nextWorkingTime(instant: Date, w: WorkHours): Date {
  const days = w.workDays.length ? w.workDays : [0, 1, 2, 3, 4, 5, 6];
  let { date, hour, weekday } = zonedParts(instant, w.timezone);
  for (let i = 0; i < 14; i++) {
    const working = days.includes(weekday);
    if (working && i === 0 && hour >= w.workStartHour && hour < w.workEndHour) return instant;
    if (working && (i > 0 || hour < w.workStartHour)) {
      return zonedToUtc(`${date}T${String(w.workStartHour).padStart(2, "0")}:00`, w.timezone)!;
    }
    date = addDaysToDate(date, 1);
    weekday = (weekday + 1) % 7;
    hour = -1;
  }
  return instant;
}

/**
 * When a sequence step becomes due: `dayOffset` calendar days after enrollment, at the start of
 * the working day (day 0 = right away, if inside working hours), never earlier than `notBefore`.
 */
export function stepDueAt(startedAt: Date, dayOffset: number, w: WorkHours, notBefore = new Date(0)): Date {
  let due: Date;
  if (dayOffset <= 0) {
    due = nextWorkingTime(startedAt, w);
  } else {
    const startDate = zonedParts(startedAt, w.timezone).date;
    const target = zonedToUtc(`${addDaysToDate(startDate, dayOffset)}T${String(w.workStartHour).padStart(2, "0")}:00`, w.timezone)!;
    due = nextWorkingTime(target, w);
  }
  return due < notBefore ? nextWorkingTime(notBefore, w) : due;
}

/** Deterministic A/B split so the same lead always gets the same variant for a step. */
export function pickVariant(enrollmentId: string, stepId: string, hasB: boolean): "A" | "B" {
  if (!hasB) return "A";
  const byte = createHash("sha1").update(`${enrollmentId}:${stepId}`).digest()[0];
  return byte % 2 === 0 ? "A" : "B";
}

/** True if `instant` falls inside quiet hours (which may wrap past midnight, e.g. 22:00–08:00). */
export function inQuietHours(instant: Date, tz: string, start?: string | null, end?: string | null): boolean {
  if (!start || !end || start === end) return false;
  const { hour, minute } = zonedParts(instant, tz);
  const now = hour * 60 + minute;
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const a = toMin(start);
  const b = toMin(end);
  return a < b ? now >= a && now < b : now >= a || now < b;
}

/** Local calendar date `days` away from `date` (YYYY-MM-DD). */
function shiftDate(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Start/end of "today" in the user's timezone, as UTC instants. Both ends are local midnights, so
 * days with a DST change (23 or 25 hours) are covered exactly. `yesterdayStart` is the previous one.
 */
export function todayRange(now: Date, tz: string) {
  const { date } = zonedParts(now, tz);
  const start = zonedToUtc(`${date}T00:00`, tz)!;
  const end = zonedToUtc(`${shiftDate(date, 1)}T00:00`, tz)!;
  const yesterdayStart = zonedToUtc(`${shiftDate(date, -1)}T00:00`, tz)!;
  return { date, start, end, yesterdayStart };
}

export function addDays(instant: Date, days: number) {
  return new Date(instant.getTime() + days * DAY);
}

import { z } from "zod";
import { SERVICE_KEYS } from "@/lib/services";

const optionalUrl = z.union([z.literal(""), z.url({ protocol: /^https?$/, error: "Enter a full URL starting with https://" })]);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");

export const passwordSchema = z
  .object({
    current: z.string().min(1, "Enter your current password"),
    password: z.string().min(10, "Use at least 10 characters").max(200),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { message: "Passwords don't match", path: ["confirm"] });
export type PasswordInput = z.input<typeof passwordSchema>;

export const profileSchema = z.object({
  myName: z.string().trim().max(100),
  businessName: z.string().trim().max(120),
  signature: z.string().max(1000),
  services: z.string().max(2000),
  portfolioLinks: z.string().max(3000), // one URL per line
  pastResults: z.string().max(4000),
  bookingLink: optionalUrl,
  preferredNiches: z.string().max(1000), // comma-separated
  offeredServices: z.array(z.enum(SERVICE_KEYS)).max(SERVICE_KEYS.length), // empty = all
});
export type ProfileInput = z.infer<typeof profileSchema>;

export const outreachSchema = z.object({
  dailyEmailLimit: z.coerce.number().int().min(1).max(500),
  optOutFooterEnabled: z.boolean(),
  optOutFooterText: z.string().trim().max(300),
  defaultCountry: z.string().trim().length(2, "Use a 2-letter country code like PK").toUpperCase(),
  autoTriage: z.boolean(),
  deepAuditMinScore: z.coerce.number().int().min(0).max(100),
  deepAuditAi: z.boolean(),
});
export type OutreachInput = z.infer<typeof outreachSchema>;

export const hoursSchema = z
  .object({
    timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "Unknown timezone"),
    workStartHour: z.coerce.number().int().min(0).max(23),
    workEndHour: z.coerce.number().int().min(1).max(24),
    workDays: z.array(z.number().int().min(0).max(6)).min(1, "Pick at least one day"),
    quietStart: z.union([z.literal(""), hhmm]),
    quietEnd: z.union([z.literal(""), hhmm]),
  })
  .refine((d) => d.workEndHour > d.workStartHour, { message: "End must be after start", path: ["workEndHour"] });
export type HoursInput = z.infer<typeof hoursSchema>;

export const providerEnum = z.enum(["OPENAI", "GEMINI", "ANTHROPIC", "OPENCODE"]);

export const apiKeySchema = z.object({
  provider: providerEnum,
  apiKey: z.string().trim().min(20, "That key looks too short").max(500),
});

const modelName = z.string().trim().max(120);

export const aiPrefsSchema = z.object({
  defaultProvider: providerEnum,
  defaultModels: z.object({ OPENAI: modelName, GEMINI: modelName, ANTHROPIC: modelName, OPENCODE: modelName }),
  agentOverrides: z.record(
    z.string(),
    z.object({ provider: z.union([z.literal(""), providerEnum]), model: modelName }),
  ),
  monthlyBudgetUsd: z.union([z.literal(""), z.coerce.number().min(0).max(100000)]),
  budgetHardStop: z.boolean().default(false),
});
export type AiPrefsInput = z.input<typeof aiPrefsSchema>;

/** Splits a textarea/comma list into clean unique values. */
export function splitList(value: string, sep: RegExp = /[\n,]/): string[] {
  return [...new Set(value.split(sep).map((v) => v.trim()).filter(Boolean))];
}

import { z } from "zod";

export const passwordSchema = z
  .object({
    current: z.string().min(1, "Enter your current password"),
    password: z.string().min(10, "Use at least 10 characters").max(200),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { message: "Passwords don't match", path: ["confirm"] });
export type PasswordInput = z.input<typeof passwordSchema>;

export const regionSchema = z.object({
  timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "Unknown timezone"),
  defaultCountry: z.string().trim().length(2, "Use a 2-letter country code like PK").toUpperCase(),
});
export type RegionInput = z.infer<typeof regionSchema>;

/** Splits a textarea/comma list into clean unique values. */
export function splitList(value: string, sep: RegExp = /[\n,]/): string[] {
  return [...new Set(value.split(sep).map((v) => v.trim()).filter(Boolean))];
}

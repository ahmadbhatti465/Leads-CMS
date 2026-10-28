import { z } from "zod";

export const SCRIPT_KINDS = ["COLD_EMAIL", "FOLLOWUP_EMAIL", "LOOM", "CALL", "DM_INSTAGRAM", "DM_LINKEDIN", "DM_FACEBOOK"] as const;
export type ScriptKindValue = (typeof SCRIPT_KINDS)[number];

export const SCRIPT_KIND_LABEL: Record<ScriptKindValue, string> = {
  COLD_EMAIL: "Cold email",
  FOLLOWUP_EMAIL: "Follow-up email",
  LOOM: "Loom script",
  CALL: "Call script",
  DM_INSTAGRAM: "Instagram DM",
  DM_LINKEDIN: "LinkedIn DM",
  DM_FACEBOOK: "Facebook DM",
};

export const templateSchema = z.object({
  name: z.string().trim().min(1, "Name the template").max(120),
  kind: z.enum(SCRIPT_KINDS),
  subject: z.string().trim().max(300),
  body: z.string().trim().min(1, "Write the template text").max(20_000),
  language: z.enum(["en", "ur", "roman_ur"]),
  isActive: z.boolean(),
});
export type TemplateInput = z.infer<typeof templateSchema>;

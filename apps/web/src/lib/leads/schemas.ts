import { z } from "zod";

const text = (max: number) => z.string().trim().max(max);
const optionalUrl = z.union([z.literal(""), z.string().trim().max(500)]);

/** Manual add/edit lead form. URL/phone/email are normalized server-side. */
export const leadFormSchema = z.object({
  name: text(200).min(1, "Name is required"),
  firstName: text(100),
  company: text(200),
  email: z.union([z.literal(""), z.email("Invalid email")]),
  phone: text(50),
  website: optionalUrl,
  instagram: optionalUrl,
  facebook: optionalUrl,
  linkedin: optionalUrl,
  x: optionalUrl,
  tiktok: optionalUrl,
  youtube: optionalUrl,
  country: text(60),
  city: text(100),
  niche: text(100),
  source: text(100),
  notes: text(5000),
  problemFound: text(5000),
  dealValue: z.union([z.literal(""), z.coerce.number().min(0).max(100_000_000)]),
  stageId: z.string(),
  nextFollowUpAt: z.string(), // yyyy-mm-dd or ""
  custom: z.record(z.string(), z.string().max(2000)),
});
export type LeadFormInput = z.input<typeof leadFormSchema>;
export type LeadFormValues = z.output<typeof leadFormSchema>;

export const INTERACTION_KINDS = ["email_sent", "reply", "call", "dm", "loom", "note", "meeting"] as const;
export type InteractionKind = (typeof INTERACTION_KINDS)[number];

export const CALL_OUTCOMES = [
  "Connected — interested",
  "Connected — not interested",
  "Connected — call back later",
  "Meeting booked",
  "Voicemail",
  "No answer",
  "Wrong number",
  "Gatekeeper",
] as const;

export const DM_PLATFORMS = ["instagram", "linkedin", "facebook", "x", "tiktok", "whatsapp", "other"] as const;

export const logInteractionSchema = z.object({
  leadId: z.string().min(1),
  kind: z.enum(INTERACTION_KINDS),
  direction: z.enum(["IN", "OUT"]).optional(),
  subject: text(500).optional(),
  body: text(20_000).optional(),
  outcome: text(200).optional(),
  platform: text(40).optional(),
  url: z.union([z.literal(""), z.url({ protocol: /^https?$/, error: "Enter a full URL (https://…)" })]).optional(),
  occurredAt: z.string().optional(), // datetime-local
  meetingAt: z.string().optional(),
  /** Meeting link or a place ("Office", "Zoom") — free text. */
  location: text(500).optional(),
  nextFollowUpAt: z.string().optional(), // yyyy-mm-dd
});
export type LogInteractionInput = z.infer<typeof logInteractionSchema>;

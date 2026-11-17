/**
 * Document shapes, one per collection. Collection names match the old Prisma models, so data written
 * before the switch to the native driver keeps working. Ids are strings stored as `_id`; foreign keys
 * are plain strings.
 */

export type Role = "OWNER" | "MEMBER";
export type SocialPlatform = "INSTAGRAM" | "FACEBOOK" | "LINKEDIN" | "X" | "TIKTOK" | "YOUTUBE" | "OTHER";
export type CustomFieldType = "TEXT" | "NUMBER" | "DATE" | "URL" | "SELECT";
export type InteractionType = "EMAIL" | "CALL" | "LOOM" | "DM" | "NOTE" | "STAGE_CHANGE" | "MEETING";
export type Direction = "IN" | "OUT" | "NONE";
export type ReplyClass = "INTERESTED" | "MEETING_REQUEST" | "QUESTION" | "NOT_NOW" | "NOT_INTERESTED" | "UNSUBSCRIBE" | "OUT_OF_OFFICE";
export type JobStatus = "PENDING" | "RUNNING" | "DONE" | "FAILED";
export type DncKind = "EMAIL" | "DOMAIN" | "PHONE";
export type DealStatus = "OPEN" | "WON" | "LOST";

type Timestamps = { createdAt: Date; updatedAt: Date };

export type UserDoc = Timestamps & {
  _id: string;
  email: string;
  name: string | null;
  passwordHash: string;
  role: Role;
  /** Bumped on password change: sessions signed with an older value stop working. */
  sessionVersion: number;
};

export type SettingsDoc = Timestamps & {
  _id: string;
  userId: string;
  /** Dates are shown in this timezone. */
  timezone: string;
  /** Phone numbers without a country code are read as this country. */
  defaultCountry: string;
};

export type PipelineStageDoc = Timestamps & {
  _id: string;
  userId: string;
  key: string;
  name: string;
  order: number;
  color: string;
  isWon: boolean;
  isLost: boolean;
};

export type LeadDoc = Timestamps & {
  _id: string;
  userId: string;
  name: string;
  firstName: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  websiteDomain: string | null;
  country: string | null;
  city: string | null;
  niche: string | null;
  source: string | null;
  notes: string | null;
  problemFound: string | null;
  dealValue: number | null;
  stageId: string | null;
  /** Position within a Kanban column. */
  stageOrder: number;
  nextFollowUpAt: Date | null;
  lastContactedAt: Date | null;
  customValues: Record<string, unknown>;
  deletedAt: Date | null;
};

export type LeadSocialDoc = Timestamps & {
  _id: string;
  leadId: string;
  platform: SocialPlatform;
  url: string;
};

export type CustomFieldDoc = Timestamps & {
  _id: string;
  userId: string;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
};

export type TagDoc = Timestamps & {
  _id: string;
  userId: string;
  name: string;
  color: string;
};

export type LeadTagDoc = {
  _id: string;
  leadId: string;
  tagId: string;
  createdAt: Date;
};

/** One item on a lead's timeline. */
export type InteractionDoc = Timestamps & {
  _id: string;
  leadId: string;
  type: InteractionType;
  direction: Direction;
  platform: string | null;
  subject: string | null;
  body: string | null;
  outcome: string | null;
  url: string | null;
  meta: Record<string, unknown>;
  classification: ReplyClass | null;
  occurredAt: Date;
};

export type DoNotContactDoc = Timestamps & {
  _id: string;
  userId: string;
  kind: DncKind;
  /** Normalized: lowercase email / bare domain / E.164 phone. */
  value: string;
  reason: string | null;
};

export type ImportJobDoc = Timestamps & {
  _id: string;
  userId: string;
  fileName: string;
  status: JobStatus;
  total: number;
  imported: number;
  merged: number;
  duplicates: number;
  errorCount: number;
  errors: { row: number; error: string }[];
  mapping: Record<string, string>;
};

export type ImportMappingPresetDoc = Timestamps & {
  _id: string;
  userId: string;
  name: string;
  mapping: Record<string, string>;
};

export type DealDoc = Timestamps & {
  _id: string;
  leadId: string;
  title: string;
  value: number;
  currency: string;
  status: DealStatus;
  closedAt: Date | null;
};

export type MeetingDoc = Timestamps & {
  _id: string;
  leadId: string;
  startsAt: Date;
  durationMin: number;
  location: string | null;
  notes: string | null;
};

/** One document per key; inserting an existing key fails, which makes one-time steps race-free. */
export type LockDoc = { _id: string; createdAt: Date };

import { randomBytes } from "node:crypto";
import { MongoClient, MongoServerError, type Db, type Document, type IndexSpecification, type CreateIndexesOptions } from "mongodb";
import type {
  CustomFieldDoc,
  DealDoc,
  DoNotContactDoc,
  ImportJobDoc,
  ImportMappingPresetDoc,
  InteractionDoc,
  LeadDoc,
  LeadSocialDoc,
  LeadTagDoc,
  LockDoc,
  MeetingDoc,
  PipelineStageDoc,
  SettingsDoc,
  TagDoc,
  UserDoc,
} from "./types";

export type * from "./types";
export * from "./defaults";
import { DEFAULT_STAGES } from "./defaults";

const globalForMongo = globalThis as unknown as { mongoClient?: MongoClient };

function mongoUrl(): string {
  // DATABASE_URL is the canonical variable; fall back to MONGODB_URI (what
  // Vercel sets when you connect a MongoDB Atlas integration) so the app works
  // without adding a second environment variable.
  return process.env.DATABASE_URL ?? process.env.MONGODB_URI ?? "";
}

function client(): MongoClient {
  const url = mongoUrl();
  if (!url) throw new Error("DATABASE_URL (or MONGODB_URI) is not set");
  // One client per process, reused across hot reloads in dev. The driver connects on first use, so
  // importing this module never needs a database (e.g. `next build` collecting page data).
  globalForMongo.mongoClient ??= new MongoClient(url);
  return globalForMongo.mongoClient;
}

/** The app database (the name in DATABASE_URL/MONGODB_URI, e.g. `/leadflow`; "leadflow" if none is given). */
export function db(): Db {
  const name = new URL(mongoUrl() ?? "mongodb://x/").pathname.replace(/^\//, "") || "leadflow";
  return client().db(name);
}

/** Closes the shared client (scripts call this so the process can exit). */
export async function closeDb() {
  await globalForMongo.mongoClient?.close();
  globalForMongo.mongoClient = undefined;
}

/** Typed collections. Names match the old Prisma models so existing data stays readable. */
export const col = {
  users: () => db().collection<UserDoc>("User"),
  settings: () => db().collection<SettingsDoc>("Settings"),
  stages: () => db().collection<PipelineStageDoc>("PipelineStage"),
  leads: () => db().collection<LeadDoc>("Lead"),
  socials: () => db().collection<LeadSocialDoc>("LeadSocial"),
  customFields: () => db().collection<CustomFieldDoc>("CustomField"),
  tags: () => db().collection<TagDoc>("Tag"),
  leadTags: () => db().collection<LeadTagDoc>("LeadTag"),
  interactions: () => db().collection<InteractionDoc>("Interaction"),
  doNotContact: () => db().collection<DoNotContactDoc>("DoNotContact"),
  importJobs: () => db().collection<ImportJobDoc>("ImportJob"),
  importPresets: () => db().collection<ImportMappingPresetDoc>("ImportMappingPreset"),
  deals: () => db().collection<DealDoc>("Deal"),
  meetings: () => db().collection<MeetingDoc>("Meeting"),
  locks: () => db().collection<LockDoc>("Lock"),
};

/** A new document id: 25 lowercase letters/digits starting with "c", like the ids already stored. */
export function newId(): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  const bytes = randomBytes(24);
  let id = "c";
  for (const b of bytes) id += alphabet[b % 36];
  return id;
}

/** Fields every new document gets: a fresh id and both timestamps. */
export function stamp(now = new Date()) {
  return { _id: newId(), createdAt: now, updatedAt: now };
}

/** A complete new lead document: every optional field is stored as null so `{ field: null }` filters match. */
export function newLead(fields: Pick<LeadDoc, "userId" | "name"> & Partial<Omit<LeadDoc, "_id">>): LeadDoc {
  return {
    ...stamp(),
    firstName: null,
    company: null,
    email: null,
    phone: null,
    website: null,
    websiteDomain: null,
    country: null,
    city: null,
    niche: null,
    source: null,
    notes: null,
    problemFound: null,
    dealValue: null,
    stageId: null,
    stageOrder: 0,
    nextFollowUpAt: null,
    lastContactedAt: null,
    customValues: {},
    deletedAt: null,
    ...fields,
  };
}

/** A complete new timeline entry. */
export function newInteraction(
  fields: Pick<InteractionDoc, "leadId" | "type"> & Partial<Omit<InteractionDoc, "_id" | "leadId" | "type">>,
): InteractionDoc {
  const base = stamp();
  return {
    ...base,
    direction: "NONE",
    platform: null,
    subject: null,
    body: null,
    outcome: null,
    url: null,
    meta: {},
    classification: null,
    occurredAt: base.createdAt,
    ...fields,
  };
}

/** Creates the owner account with its settings and the default pipeline stages. */
export async function createOwner(u: { name: string; email: string; passwordHash: string }) {
  const user: UserDoc = { ...stamp(), name: u.name, email: u.email, passwordHash: u.passwordHash, role: "OWNER", sessionVersion: 0 };
  await col.users().insertOne(user);
  await col.settings().insertOne({ ...stamp(), userId: user._id, timezone: "Asia/Karachi", defaultCountry: "PK" });
  await col.stages().insertMany(
    DEFAULT_STAGES.map((s, order) => ({
      ...stamp(),
      userId: user._id,
      key: s.key,
      name: s.name,
      color: s.color,
      order,
      isWon: "isWon" in s,
      isLost: "isLost" in s,
    })),
  );
  return user;
}

/** True for a duplicate-key error (a unique index rejected the write). */
export function isDuplicateKey(err: unknown): boolean {
  return err instanceof MongoServerError && err.code === 11000;
}

/** Escapes text for use inside a `$regex` (search boxes). */
export function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Maps `_id` to `id`, the shape pages and components use. */
export function withId<T extends { _id: string }>(doc: T): Omit<T, "_id"> & { id: string } {
  const { _id, ...rest } = doc;
  return { id: _id, ...rest };
}

const INDEXES: [collection: () => { createIndex(spec: IndexSpecification, opts?: CreateIndexesOptions): Promise<string> }, IndexSpecification, CreateIndexesOptions?][] = [
  [col.users, { email: 1 }, { unique: true }],
  [col.settings, { userId: 1 }, { unique: true }],
  [col.stages, { userId: 1, key: 1 }, { unique: true }],
  [col.stages, { userId: 1, order: 1 }],
  [col.leads, { userId: 1, deletedAt: 1, stageId: 1 }],
  [col.leads, { userId: 1, email: 1 }],
  [col.leads, { userId: 1, phone: 1 }],
  [col.leads, { userId: 1, websiteDomain: 1 }],
  [col.leads, { userId: 1, nextFollowUpAt: 1 }],
  [col.leads, { userId: 1, createdAt: 1 }],
  [col.socials, { leadId: 1, platform: 1 }, { unique: true }],
  [col.customFields, { userId: 1, key: 1 }, { unique: true }],
  [col.tags, { userId: 1, name: 1 }, { unique: true }],
  [col.leadTags, { leadId: 1, tagId: 1 }, { unique: true }],
  [col.leadTags, { tagId: 1 }],
  [col.interactions, { leadId: 1, occurredAt: 1 }],
  [col.doNotContact, { userId: 1, kind: 1, value: 1 }, { unique: true }],
  [col.importPresets, { userId: 1, name: 1 }, { unique: true }],
  [col.deals, { leadId: 1 }],
  [col.meetings, { leadId: 1 }],
  [col.meetings, { startsAt: 1 }],
];

/**
 * Creates the indexes the app relies on (unique ones keep emails, stage keys, tag names… unique).
 * Safe to run any time: existing indexes are kept, also ones created earlier under other names.
 */
export async function ensureIndexes() {
  for (const [collection, spec, opts] of INDEXES) {
    try {
      await collection().createIndex(spec, opts);
    } catch (err) {
      // 85/86: an equivalent index already exists under another name (e.g. made by Prisma).
      if (!(err instanceof MongoServerError && (err.code === 85 || err.code === 86))) throw err;
    }
  }
}

export type { Document };

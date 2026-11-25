"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { col, isDuplicateKey, newLead, stamp, type InteractionType } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { leadFormSchema, logInteractionSchema, type LeadFormInput, type LogInteractionInput } from "@/lib/leads/schemas";
import {
  addInteraction,
  advanceStageTo,
  changeStage,
  leadDataFromForm,
  ownsLead,
  syncSocials,
} from "@/lib/leads/service";
import { idSchema, isId, pickCustomValues } from "@/lib/ids";
import { getSettings, requireUserId } from "@/lib/session";
import { zonedToUtc } from "@/lib/time";

const ids = z.array(idSchema).min(1).max(5000);

function revalidateLeads(leadId?: string) {
  revalidatePath("/leads");
  revalidatePath("/pipeline");
  if (leadId) revalidatePath(`/leads/${leadId}`);
}

// ───────────── Create / update / delete ─────────────

export async function saveLead(id: string | null, input: LeadFormInput): Promise<ActionResult<{ id: string }>> {
  const userId = await requireUserId();
  if (id !== null && !isId(id)) return fail("Lead not found");
  const parsed = leadFormSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const settings = await getSettings(userId);
  const { data, socials, errors } = leadDataFromForm(parsed.data, settings.defaultCountry);
  if (Object.keys(errors).length) return fail(Object.values(errors)[0], errors);
  // Only values of defined custom fields are stored (keys become MongoDB field names).
  const fieldKeys = (await col.customFields().find({ userId }, { projection: { key: 1 } }).toArray()).map((f) => f.key);
  data.customValues = pickCustomValues(data.customValues, fieldKeys);

  const stageId = parsed.data.stageId || null;
  if (stageId && !(await col.stages().findOne({ _id: stageId, userId }))) return fail("Unknown stage");
  const nextFollowUpAt = parsed.data.nextFollowUpAt ? zonedToUtc(parsed.data.nextFollowUpAt, settings.timezone) : null;

  let leadId: string;
  if (id) {
    if (!(await col.leads().findOne({ _id: id, userId, deletedAt: null }, { projection: { _id: 1 } }))) return fail("Lead not found");
    await col.leads().updateOne({ _id: id, userId }, { $set: { ...data, nextFollowUpAt, updatedAt: new Date() } });
    await changeStage(userId, id, stageId);
    await syncSocials(id, socials);
    leadId = id;
  } else {
    const lead = newLead({ ...data, userId, stageId, nextFollowUpAt });
    await col.leads().insertOne(lead);
    await syncSocials(lead._id, socials);
    await addInteraction(lead._id, { type: "NOTE", direction: "NONE", body: "Lead added manually" });
    leadId = lead._id;
  }

  revalidateLeads(leadId);
  return { ok: true, message: id ? "Lead updated" : "Lead added", data: { id: leadId } };
}

/** Soft-deletes leads (they disappear from lists but history is kept). */
export async function deleteLeads(leadIds: string[]): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = ids.safeParse(leadIds);
  if (!parsed.success) return fail("Nothing selected");
  const { modifiedCount: count } = await col
    .leads()
    .updateMany({ _id: { $in: parsed.data }, userId, deletedAt: null }, { $set: { deletedAt: new Date(), updatedAt: new Date() } });
  revalidateLeads();
  return { ok: true, message: `Deleted ${count} lead${count === 1 ? "" : "s"}` };
}

export async function restoreLead(leadId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(leadId)) return fail("Lead not found");
  await col.leads().updateOne({ _id: leadId, userId }, { $set: { deletedAt: null, updatedAt: new Date() } });
  revalidateLeads(leadId);
  return { ok: true, message: "Lead restored" };
}

// ───────────── Stages & Kanban ─────────────

export async function bulkSetStage(leadIds: string[], stageId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = ids.safeParse(leadIds);
  if (!parsed.success) return fail("Nothing selected");
  if (typeof stageId !== "string" || (stageId && !isId(stageId))) return fail("Unknown stage");
  let moved = 0;
  if (stageId && !(await col.stages().findOne({ _id: stageId, userId }))) return fail("Unknown stage");
  for (const id of parsed.data) {
    if (await changeStage(userId, id, stageId || null).catch(() => false)) moved++;
  }
  revalidateLeads();
  return { ok: true, message: `Moved ${moved} lead${moved === 1 ? "" : "s"}` };
}

/** Kanban drop: moves a lead into a stage at a position between two neighbours. */
const orderArg = z.number().finite().nullable();

export async function moveLead(leadId: string, stageId: string, prevOrder: number | null, nextOrder: number | null): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(leadId) || !isId(stageId) || !orderArg.safeParse(prevOrder).success || !orderArg.safeParse(nextOrder).success) {
    return fail("Invalid move");
  }
  if (!(await ownsLead(userId, leadId))) return fail("Lead not found");
  if (!(await col.stages().findOne({ _id: stageId, userId }, { projection: { _id: 1 } }))) return fail("Unknown stage");
  const stageOrder =
    prevOrder != null && nextOrder != null
      ? (prevOrder + nextOrder) / 2
      : prevOrder != null
        ? prevOrder + 1
        : nextOrder != null
          ? nextOrder - 1
          : 0;
  await changeStage(userId, leadId, stageId);
  await col.leads().updateOne({ _id: leadId, userId }, { $set: { stageOrder, updatedAt: new Date() } });
  revalidateLeads(leadId);
  return { ok: true };
}

// ───────────── Tags ─────────────

/** Links tags to leads; links that already exist are skipped (the unique index rejects them). */
async function addTags(leadIds: string[], tagIds: string[]) {
  const docs = leadIds.flatMap((leadId) => tagIds.map((tagId) => ({ _id: stamp()._id, leadId, tagId, createdAt: new Date() })));
  if (!docs.length) return;
  try {
    await col.leadTags().insertMany(docs, { ordered: false });
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
  }
}

const tagSchema = z.object({
  name: z.string().trim().min(1, "Tag name required").max(40),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).default("#6366f1"),
});

export async function createTag(input: { name: string; color?: string }): Promise<ActionResult<{ id: string; name: string; color: string }>> {
  const userId = await requireUserId();
  const parsed = tagSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const tag = await col
    .tags()
    .findOneAndUpdate({ userId, name: parsed.data.name }, { $setOnInsert: { ...stamp(), userId, ...parsed.data } }, { upsert: true, returnDocument: "after" });
  revalidatePath("/settings/tags");
  return { ok: true, data: { id: tag!._id, name: tag!.name, color: tag!.color } };
}

export async function bulkTag(leadIds: string[], tagId: string, mode: "add" | "remove"): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = ids.safeParse(leadIds);
  if (!parsed.success) return fail("Nothing selected");
  if (!isId(tagId) || (mode !== "add" && mode !== "remove")) return fail("Unknown tag");
  const tag = await col.tags().findOne({ _id: tagId, userId });
  if (!tag) return fail("Unknown tag");
  const owned = (await col.leads().find({ _id: { $in: parsed.data }, userId }, { projection: { _id: 1 } }).toArray()).map((l) => l._id);
  if (mode === "add") await addTags(owned, [tagId]);
  else await col.leadTags().deleteMany({ tagId, leadId: { $in: owned } });
  revalidateLeads();
  return { ok: true, message: `${mode === "add" ? "Tagged" : "Untagged"} ${owned.length} lead${owned.length === 1 ? "" : "s"}` };
}

export async function setLeadTags(leadId: string, tagIds: string[]): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsedTags = z.array(idSchema).max(500).safeParse(tagIds);
  if (!isId(leadId) || !parsedTags.success) return fail("Invalid tags");
  tagIds = parsedTags.data;
  if (!(await ownsLead(userId, leadId))) return fail("Lead not found");
  const valid = (await col.tags().find({ userId, _id: { $in: tagIds } }, { projection: { _id: 1 } }).toArray()).map((t) => t._id);
  await col.leadTags().deleteMany({ leadId, tagId: { $nin: valid } });
  await addTags([leadId], valid);
  revalidateLeads(leadId);
  return { ok: true };
}

// ───────────── Timeline ─────────────

const KIND_MAP: Record<LogInteractionInput["kind"], { type: InteractionType; direction: "IN" | "OUT" | "NONE" }> = {
  email_sent: { type: "EMAIL", direction: "OUT" },
  reply: { type: "EMAIL", direction: "IN" },
  call: { type: "CALL", direction: "OUT" },
  dm: { type: "DM", direction: "OUT" },
  loom: { type: "LOOM", direction: "OUT" },
  note: { type: "NOTE", direction: "NONE" },
  meeting: { type: "MEETING", direction: "NONE" },
};

export async function logInteraction(input: LogInteractionInput): Promise<ActionResult<{ interactionId: string }>> {
  const userId = await requireUserId();
  const parsed = logInteractionSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const v = parsed.data;
  if (!(await ownsLead(userId, v.leadId))) return fail("Lead not found");
  const { timezone } = await getSettings(userId);

  const base = KIND_MAP[v.kind];
  const direction = v.kind === "dm" && v.direction ? v.direction : base.direction;
  const occurredAt = (v.occurredAt && zonedToUtc(v.occurredAt, timezone)) || new Date();

  if (v.kind === "reply" && !v.body) return fail("Paste the reply text");
  if (v.kind === "note" && !v.body) return fail("Write a note");
  if (v.kind === "email_sent" && !v.body && !v.subject) return fail("Paste the email you sent");
  if (v.kind === "loom" && !v.url) return fail("Add the Loom link");
  if (v.kind === "meeting" && !v.meetingAt) return fail("Pick the meeting date and time");
  const startsAt = v.kind === "meeting" ? zonedToUtc(v.meetingAt!, timezone) : null;
  if (v.kind === "meeting" && !startsAt) return fail("Invalid meeting time");

  const result = await (async () => {
    if (v.kind === "meeting" && startsAt) {
      const location = v.location || v.url || null;
      const link = location && /^https?:\/\/\S+$/i.test(location) ? location : null;
      await col.meetings().insertOne({ ...stamp(), leadId: v.leadId, startsAt, durationMin: 30, location, notes: v.body || null });
      const row = await addInteraction(v.leadId, {
        type: "MEETING",
        direction: "NONE",
        body: v.body || null,
        url: link,
        outcome: "Meeting scheduled",
        meta: { startsAt: startsAt.toISOString(), ...(location && !link ? { location } : {}) },
      });
      await advanceStageTo(userId, v.leadId, "call_booked");
      return { interactionId: row._id };
    }

    const row = await addInteraction(v.leadId, {
      type: base.type,
      direction,
      subject: v.subject || null,
      body: v.body || null,
      outcome: v.outcome || null,
      platform: v.platform || (base.type === "EMAIL" ? "email" : null),
      url: v.url || null,
      occurredAt,
    });

    if (direction === "OUT" && base.type !== "NOTE") await advanceStageTo(userId, v.leadId, "contacted");
    if (direction === "IN") await advanceStageTo(userId, v.leadId, "replied");
    if (v.kind === "call" && v.outcome === "Meeting booked") await advanceStageTo(userId, v.leadId, "call_booked");

    if (v.nextFollowUpAt !== undefined) {
      const nextFollowUpAt = v.nextFollowUpAt ? zonedToUtc(v.nextFollowUpAt, timezone) : null;
      await col.leads().updateOne({ _id: v.leadId, userId }, { $set: { nextFollowUpAt, updatedAt: new Date() } });
    }
    return { interactionId: row._id };
  })();

  revalidateLeads(v.leadId);
  return {
    ok: true,
    message: "Logged to timeline",
    data: result,
  };
}

export async function deleteInteraction(interactionId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(interactionId)) return fail("Not found");
  const row = await col.interactions().findOne({ _id: interactionId }, { projection: { leadId: 1 } });
  if (!row || !(await col.leads().findOne({ _id: row.leadId, userId }, { projection: { _id: 1 } }))) return fail("Not found");
  await col.interactions().deleteOne({ _id: interactionId });
  revalidateLeads(row.leadId);
  return { ok: true, message: "Removed from timeline" };
}

export async function setFollowUp(leadId: string, date: string | null): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(leadId) || (date !== null && typeof date !== "string")) return fail("Invalid date");
  if (!(await ownsLead(userId, leadId))) return fail("Lead not found");
  const { timezone } = await getSettings(userId);
  const at = date ? zonedToUtc(date, timezone) : null;
  if (date && !at) return fail("Invalid date");
  await col.leads().updateOne({ _id: leadId, userId }, { $set: { nextFollowUpAt: at, updatedAt: new Date() } });
  revalidateLeads(leadId);
  return { ok: true, message: at ? "Follow-up date set" : "Follow-up cleared" };
}

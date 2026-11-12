"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, type InteractionType } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { leadFormSchema, logInteractionSchema, type LeadFormInput, type LogInteractionInput } from "@/lib/leads/schemas";
import {
  addInteraction,
  advanceStageTo,
  assertLeadOwner,
  changeStage,
  leadDataFromForm,
  syncSocials,
} from "@/lib/leads/service";
import { haltLeadSequences } from "@/lib/sequences/engine";
import { getSettings, requireUserId } from "@/lib/session";
import { zonedToUtc } from "@/lib/time";
import { rescoreSoon } from "@/lib/rescore";
import { emitSoon, leadSummary, transaction } from "@/lib/integrations";

const ids = z.array(z.string().min(1)).min(1).max(5000);

function revalidateLeads(leadId?: string) {
  revalidatePath("/leads");
  revalidatePath("/pipeline");
  revalidatePath("/");
  if (leadId) revalidatePath(`/leads/${leadId}`);
}

// ───────────── Create / update / delete ─────────────

export async function saveLead(id: string | null, input: LeadFormInput): Promise<ActionResult<{ id: string }>> {
  const userId = await requireUserId();
  const parsed = leadFormSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const settings = await getSettings(userId);
  const { data, socials, errors } = leadDataFromForm(parsed.data, settings.defaultCountry);
  if (Object.keys(errors).length) return fail(Object.values(errors)[0], errors);

  const stageId = parsed.data.stageId || null;
  if (stageId && !(await prisma.pipelineStage.findFirst({ where: { id: stageId, userId } }))) return fail("Unknown stage");
  const nextFollowUpAt = parsed.data.nextFollowUpAt ? zonedToUtc(parsed.data.nextFollowUpAt, settings.timezone) : null;

  const leadId = await transaction(async (tx) => {
    if (id) {
      await assertLeadOwner(userId, id);
      await tx.lead.update({ where: { id }, data: { ...data, nextFollowUpAt } });
      if (stageId !== undefined) await changeStage(tx, userId, id, stageId);
      await syncSocials(tx, id, socials);
      return id;
    }
    const lead = await tx.lead.create({ data: { ...data, userId, stageId, nextFollowUpAt } });
    emitSoon(userId, "lead.created", { lead: leadSummary(lead), source: "manual" });
    await syncSocials(tx, lead.id, socials);
    await addInteraction(tx, lead.id, { type: "NOTE", direction: "NONE", body: "Lead added manually" });
    return lead.id;
  });

  revalidateLeads(leadId);
  rescoreSoon([leadId]);
  return { ok: true, message: id ? "Lead updated" : "Lead added", data: { id: leadId } };
}

/** Soft-deletes leads (they disappear from lists but history is kept). */
export async function deleteLeads(leadIds: string[]): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = ids.safeParse(leadIds);
  if (!parsed.success) return fail("Nothing selected");
  const now = new Date();
  const { count } = await prisma.lead.updateMany({
    where: { id: { in: parsed.data }, userId, deletedAt: null },
    data: { deletedAt: now },
  });
  // Stop their sequences and close their open tasks so they don't keep showing up as due.
  const owned = { leadId: { in: parsed.data }, lead: { userId } };
  await prisma.$transaction([
    prisma.sequenceEnrollment.updateMany({
      where: { ...owned, status: { in: ["ACTIVE", "PAUSED"] } },
      data: { status: "STOPPED", pausedReason: "Lead deleted", nextRunAt: null },
    }),
    prisma.task.updateMany({
      where: { ...owned, userId, status: { in: ["OPEN", "SNOOZED"] } },
      data: { status: "SKIPPED", completedAt: now },
    }),
  ]);
  revalidateLeads();
  return { ok: true, message: `Deleted ${count} lead${count === 1 ? "" : "s"}` };
}

/** Queues a quick website audit for the worker's next triage pass (about every 2 minutes). */
export async function requestTriage(leadIds: string[]): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = ids.safeParse(leadIds);
  if (!parsed.success) return fail("Nothing selected");
  const { count } = await prisma.lead.updateMany({
    where: { id: { in: parsed.data }, userId, deletedAt: null, website: { not: null } },
    data: { triageRequestedAt: new Date() },
  });
  if (!count) return fail("None of the selected leads has a website");
  const skipped = parsed.data.length - count;
  return {
    ok: true,
    message: `Queued ${count} quick audit${count === 1 ? "" : "s"} — results in a few minutes (the worker must be running)${skipped ? `; ${skipped} without a website skipped` : ""}`,
  };
}

export async function restoreLead(leadId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  await prisma.lead.updateMany({ where: { id: leadId, userId }, data: { deletedAt: null } });
  revalidateLeads(leadId);
  return { ok: true, message: "Lead restored" };
}

// ───────────── Stages & Kanban ─────────────

export async function bulkSetStage(leadIds: string[], stageId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = ids.safeParse(leadIds);
  if (!parsed.success) return fail("Nothing selected");
  if (typeof stageId !== "string") return fail("Unknown stage");
  let moved = 0;
  await transaction(
    async (tx) => {
      for (const id of parsed.data) if (await changeStage(tx, userId, id, stageId || null)) moved++;
    },
    { timeout: 60_000 },
  );
  revalidateLeads();
  rescoreSoon(parsed.data);
  return { ok: true, message: `Moved ${moved} lead${moved === 1 ? "" : "s"}` };
}

/** Kanban drop: moves a lead into a stage at a position between two neighbours. */
const orderArg = z.number().finite().nullable();

export async function moveLead(leadId: string, stageId: string, prevOrder: number | null, nextOrder: number | null): Promise<ActionResult> {
  const userId = await requireUserId();
  if (typeof leadId !== "string" || typeof stageId !== "string" || !orderArg.safeParse(prevOrder).success || !orderArg.safeParse(nextOrder).success) {
    return fail("Invalid move");
  }
  await assertLeadOwner(userId, leadId);
  const stageOrder =
    prevOrder != null && nextOrder != null
      ? (prevOrder + nextOrder) / 2
      : prevOrder != null
        ? prevOrder + 1
        : nextOrder != null
          ? nextOrder - 1
          : 0;
  await transaction(async (tx) => {
    await changeStage(tx, userId, leadId, stageId);
    await tx.lead.update({ where: { id: leadId }, data: { stageOrder } });
  });
  revalidateLeads(leadId);
  rescoreSoon([leadId]);
  return { ok: true };
}

// ───────────── Tags ─────────────

const tagSchema = z.object({
  name: z.string().trim().min(1, "Tag name required").max(40),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).default("#6366f1"),
});

export async function createTag(input: { name: string; color?: string }): Promise<ActionResult<{ id: string; name: string; color: string }>> {
  const userId = await requireUserId();
  const parsed = tagSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const tag = await prisma.tag.upsert({
    where: { userId_name: { userId, name: parsed.data.name } },
    update: {},
    create: { userId, ...parsed.data },
    select: { id: true, name: true, color: true },
  });
  revalidatePath("/settings/tags");
  return { ok: true, data: tag };
}

export async function bulkTag(leadIds: string[], tagId: string, mode: "add" | "remove"): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = ids.safeParse(leadIds);
  if (!parsed.success) return fail("Nothing selected");
  if (typeof tagId !== "string" || (mode !== "add" && mode !== "remove")) return fail("Unknown tag");
  const tag = await prisma.tag.findFirst({ where: { id: tagId, userId } });
  if (!tag) return fail("Unknown tag");
  const owned = await prisma.lead.findMany({ where: { id: { in: parsed.data }, userId }, select: { id: true } });
  if (mode === "add") {
    await prisma.leadTag.createMany({ data: owned.map((l) => ({ leadId: l.id, tagId })), skipDuplicates: true });
  } else {
    await prisma.leadTag.deleteMany({ where: { tagId, leadId: { in: owned.map((l) => l.id) } } });
  }
  revalidateLeads();
  return { ok: true, message: `${mode === "add" ? "Tagged" : "Untagged"} ${owned.length} lead${owned.length === 1 ? "" : "s"}` };
}

export async function setLeadTags(leadId: string, tagIds: string[]): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsedTags = z.array(z.string().max(100)).max(500).safeParse(tagIds);
  if (!parsedTags.success) return fail("Invalid tags");
  tagIds = parsedTags.data;
  await assertLeadOwner(userId, leadId);
  const valid = await prisma.tag.findMany({ where: { userId, id: { in: tagIds } }, select: { id: true } });
  await prisma.$transaction([
    prisma.leadTag.deleteMany({ where: { leadId, tagId: { notIn: valid.map((t) => t.id) } } }),
    prisma.leadTag.createMany({ data: valid.map((t) => ({ leadId, tagId: t.id })), skipDuplicates: true }),
  ]);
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

export async function logInteraction(input: LogInteractionInput): Promise<ActionResult<{ interactionId: string; pausedSequences: number }>> {
  const userId = await requireUserId();
  const parsed = logInteractionSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const v = parsed.data;
  await assertLeadOwner(userId, v.leadId);
  const { timezone } = await getSettings(userId);

  const base = KIND_MAP[v.kind];
  const direction = v.kind === "dm" && v.direction ? v.direction : base.direction;
  const occurredAt = (v.occurredAt && zonedToUtc(v.occurredAt, timezone)) || new Date();

  if (v.kind === "reply" && !v.body) return fail("Paste the reply text");
  if (v.kind === "note" && !v.body) return fail("Write a note");
  if (v.kind === "email_sent" && !v.body && !v.subject) return fail("Paste the email you sent");
  if (v.kind === "loom" && !v.url) return fail("Add the Loom link");
  if (v.kind === "meeting" && !v.meetingAt) return fail("Pick the meeting date and time");

  const result = await transaction(async (tx) => {
    if (v.kind === "meeting") {
      const startsAt = zonedToUtc(v.meetingAt!, timezone);
      if (!startsAt) throw new Error("Invalid meeting time");
      const meeting = await tx.meeting.create({ data: { leadId: v.leadId, startsAt, location: v.url || null, notes: v.body || null } });
      const row = await addInteraction(tx, v.leadId, {
        type: "MEETING",
        direction: "NONE",
        body: v.body || null,
        url: v.url || null,
        outcome: `Meeting scheduled`,
        meta: { startsAt: startsAt.toISOString() },
      });
      await advanceStageTo(tx, userId, v.leadId, "call_booked");
      await haltLeadSequences(tx, v.leadId, "pause", "Meeting booked");
      // Same payload shape as POST /api/integrations/meetings.
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: v.leadId } });
      emitSoon(userId, "meeting.created", {
        lead: leadSummary(lead),
        leadId: v.leadId,
        meetingId: meeting.id,
        startsAt: startsAt.toISOString(),
        location: v.url || null,
      });
      return { interactionId: row.id, pausedSequences: 0 };
    }

    const row = await addInteraction(tx, v.leadId, {
      type: base.type,
      direction,
      subject: v.subject || null,
      body: v.body || null,
      outcome: v.outcome || null,
      platform: v.platform || (base.type === "EMAIL" ? "email" : null),
      url: v.url || null,
      occurredAt,
    });

    if (direction === "OUT" && base.type !== "NOTE") await advanceStageTo(tx, userId, v.leadId, "contacted");
    // Any message from the lead auto-pauses their sequences so nothing goes out on autopilot.
    let pausedSequences = 0;
    if (direction === "IN") {
      await advanceStageTo(tx, userId, v.leadId, "replied");
      pausedSequences = await haltLeadSequences(tx, v.leadId, "pause", "Lead replied");
      emitSoon(userId, "reply.received", { leadId: v.leadId, interactionId: row.id, subject: v.subject ?? null, body: v.body ?? null });
    }
    if (v.kind === "call" && v.outcome === "Meeting booked") await advanceStageTo(tx, userId, v.leadId, "call_booked");

    if (v.nextFollowUpAt !== undefined) {
      await tx.lead.update({
        where: { id: v.leadId },
        data: { nextFollowUpAt: v.nextFollowUpAt ? zonedToUtc(v.nextFollowUpAt, timezone) : null },
      });
    }
    return { interactionId: row.id, pausedSequences };
  });

  revalidateLeads(v.leadId);
  rescoreSoon([v.leadId]);
  return {
    ok: true,
    message: result.pausedSequences ? "Logged — their sequence is paused" : "Logged to timeline",
    data: result,
  };
}

export async function deleteInteraction(interactionId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const row = await prisma.interaction.findFirst({
    where: { id: interactionId, lead: { userId } },
    select: { leadId: true },
  });
  if (!row) return fail("Not found");
  await prisma.interaction.delete({ where: { id: interactionId } });
  revalidateLeads(row.leadId);
  return { ok: true, message: "Removed from timeline" };
}

export async function setFollowUp(leadId: string, date: string | null): Promise<ActionResult> {
  const userId = await requireUserId();
  await assertLeadOwner(userId, leadId);
  const { timezone } = await getSettings(userId);
  const at = date ? zonedToUtc(date, timezone) : null;
  if (date && !at) return fail("Invalid date");
  await prisma.lead.update({ where: { id: leadId }, data: { nextFollowUpAt: at } });
  revalidateLeads(leadId);
  return { ok: true, message: at ? "Follow-up date set" : "Follow-up cleared" };
}

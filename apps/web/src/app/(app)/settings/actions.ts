"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { PublicError, publicMessage } from "@/lib/errors";
import { getSettings, requireUserId } from "@/lib/session";
import { passwordSchema, regionSchema, splitList, type PasswordInput, type RegionInput } from "@/lib/validation/settings";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

function firstIssue(error: { issues: { message: string }[] }) {
  return { ok: false as const, error: error.issues[0]?.message ?? "Invalid input" };
}

export async function changePassword(input: PasswordInput): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = passwordSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, passwordHash: true } });
  if (!(await bcrypt.compare(parsed.data.current, user.passwordHash))) return { ok: false, error: "Current password is wrong" };
  // Bumping sessionVersion signs out every other browser (a stolen session stops working too).
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: await bcrypt.hash(parsed.data.password, 12), sessionVersion: { increment: 1 } },
  });
  // …then give this browser a fresh session so the user stays signed in here. It must redirect: a page
  // re-rendered in this same request would still read the old (now revoked) cookie and bounce to /login.
  try {
    await signIn("credentials", { email: user.email, password: parsed.data.password, redirectTo: "/settings/profile?password=changed" });
  } catch (err) {
    if (err instanceof AuthError) return { ok: true, message: "Password changed — please sign in again." };
    throw err; // the redirect
  }
  return { ok: true, message: "Password changed" };
}

export async function saveRegion(input: RegionInput): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = regionSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  await getSettings(userId);
  await prisma.settings.update({ where: { userId }, data: parsed.data });
  revalidatePath("/", "layout");
  return { ok: true, message: "Region saved" };
}

// ───────────── Pipeline stages ─────────────

const stagesSchema = z.object({
  stages: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().trim().min(1, "Stage names can't be empty").max(40),
        color: z.string().regex(/^#[0-9a-f]{6}$/i, "Invalid color"),
        isWon: z.boolean(),
        isLost: z.boolean(),
      }),
    )
    .min(2, "Keep at least two stages")
    .max(20),
  deletions: z.array(z.object({ id: z.string(), moveTo: z.string() })).max(20),
});

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40) || "stage";

export async function saveStages(input: z.input<typeof stagesSchema>): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = stagesSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { stages, deletions } = parsed.data;

  const existing = await prisma.pipelineStage.findMany({ where: { userId } });
  const ownIds = new Set(existing.map((s) => s.id));
  if (stages.some((s) => s.id && !ownIds.has(s.id)) || deletions.some((d) => !ownIds.has(d.id))) {
    return { ok: false, error: "Unknown stage" };
  }
  // A stage can't be both kept and deleted, and leads can't be moved into a stage being deleted.
  const deleted = new Set(deletions.map((d) => d.id));
  if (stages.some((s) => s.id && deleted.has(s.id)) || deletions.some((d) => deleted.has(d.moveTo))) {
    return { ok: false, error: "Pick a stage to move leads into" };
  }

  try {
    await saveStagesTx(userId, existing, stages, deletions);
  } catch (err) {
    return { ok: false, error: publicMessage(err, "Couldn't save stages", "[settings]") };
  }

  revalidatePath("/pipeline");
  revalidatePath("/leads");
  revalidatePath("/settings/pipeline");
  return { ok: true, message: "Pipeline saved" };
}

async function saveStagesTx(
  userId: string,
  existing: { id: string; key: string }[],
  stages: z.infer<typeof stagesSchema>["stages"],
  deletions: z.infer<typeof stagesSchema>["deletions"],
) {
  await prisma.$transaction(async (tx) => {
    const keys = new Set(existing.map((s) => s.key));
    const finalIds: string[] = [];
    for (const [order, s] of stages.entries()) {
      if (s.id) {
        await tx.pipelineStage.update({ where: { id: s.id }, data: { name: s.name, color: s.color, isWon: s.isWon, isLost: s.isLost, order } });
        finalIds.push(s.id);
      } else {
        let key = slugify(s.name);
        for (let n = 2; keys.has(key); n++) key = `${slugify(s.name)}_${n}`;
        keys.add(key);
        const created = await tx.pipelineStage.create({
          data: { userId, key, name: s.name, color: s.color, isWon: s.isWon, isLost: s.isLost, order },
        });
        finalIds.push(created.id);
      }
    }
    for (const d of deletions) {
      // moveTo may reference a stage created in this same save (by index "new:<n>").
      const target = d.moveTo.startsWith("new:") ? finalIds[Number(d.moveTo.slice(4))] : d.moveTo;
      if (!target || !finalIds.includes(target)) throw new PublicError("Pick a stage to move leads into");
      await tx.lead.updateMany({ where: { userId, stageId: d.id }, data: { stageId: target } });
      await tx.pipelineStage.delete({ where: { id: d.id } });
    }
  });
}

// ───────────── Tags ─────────────

const tagEditSchema = z.object({
  name: z.string().trim().min(1, "Tag name required").max(40),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, "Invalid color"),
});

export async function saveTag(id: string | null, input: { name: string; color: string }): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = tagEditSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const clash = await prisma.tag.findFirst({ where: { userId, name: parsed.data.name, NOT: id ? { id } : undefined } });
  if (clash) return { ok: false, error: "A tag with that name already exists" };
  if (id) {
    const { count } = await prisma.tag.updateMany({ where: { id, userId }, data: parsed.data });
    if (!count) return { ok: false, error: "Tag not found" };
  } else {
    await prisma.tag.create({ data: { userId, ...parsed.data } });
  }
  revalidatePath("/settings/tags");
  revalidatePath("/leads");
  return { ok: true, message: "Tag saved" };
}

export async function deleteTag(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  await prisma.tag.deleteMany({ where: { id, userId } });
  revalidatePath("/settings/tags");
  revalidatePath("/leads");
  return { ok: true, message: "Tag deleted" };
}

// ───────────── Custom fields ─────────────

const customFieldSchema = z.object({
  label: z.string().trim().min(1, "Label required").max(60),
  type: z.enum(["TEXT", "NUMBER", "DATE", "URL", "SELECT"]),
  options: z.string().max(2000), // comma-separated for SELECT
});

export async function saveCustomField(id: string | null, input: z.input<typeof customFieldSchema>): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = customFieldSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { label, type } = parsed.data;
  const options = type === "SELECT" ? splitList(parsed.data.options, /,/) : [];
  if (type === "SELECT" && !options.length) return { ok: false, error: "Add at least one option" };

  if (id) {
    // The key stays stable so existing lead values keep working after a rename.
    const { count } = await prisma.customField.updateMany({ where: { id, userId }, data: { label, type, options } });
    if (!count) return { ok: false, error: "Field not found" };
  } else {
    const base = slugify(label);
    let key = base;
    for (let n = 2; await prisma.customField.findUnique({ where: { userId_key: { userId, key } } }); n++) key = `${base}_${n}`;
    await prisma.customField.create({ data: { userId, key, label, type, options } });
  }
  revalidatePath("/settings/fields");
  return { ok: true, message: "Field saved" };
}

export async function deleteCustomField(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  // Values stay in each lead's customValues JSON, so re-creating the field restores them.
  await prisma.customField.deleteMany({ where: { id, userId } });
  revalidatePath("/settings/fields");
  return { ok: true, message: "Field deleted" };
}

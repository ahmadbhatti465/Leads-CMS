"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { col, isDuplicateKey, stamp } from "@leadflow/db";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { PublicError, publicMessage } from "@/lib/errors";
import { idSchema, isId } from "@/lib/ids";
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
  const user = await col.users().findOne({ _id: userId }, { projection: { email: 1, passwordHash: 1 } });
  if (!user) return { ok: false, error: "Account not found" };
  if (!(await bcrypt.compare(parsed.data.current, user.passwordHash))) return { ok: false, error: "Current password is wrong" };
  // Bumping sessionVersion signs out every other browser (a stolen session stops working too).
  await col
    .users()
    .updateOne(
      { _id: userId },
      { $set: { passwordHash: await bcrypt.hash(parsed.data.password, 12), updatedAt: new Date() }, $inc: { sessionVersion: 1 } },
    );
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
  await col.settings().updateOne({ userId }, { $set: { ...parsed.data, updatedAt: new Date() } });
  revalidatePath("/", "layout");
  return { ok: true, message: "Region saved" };
}

// ───────────── Pipeline stages ─────────────

const stagesSchema = z.object({
  stages: z
    .array(
      z.object({
        id: idSchema.optional(),
        name: z.string().trim().min(1, "Stage names can't be empty").max(40),
        color: z.string().regex(/^#[0-9a-f]{6}$/i, "Invalid color"),
        isWon: z.boolean(),
        isLost: z.boolean(),
      }),
    )
    .min(2, "Keep at least two stages")
    .max(20),
  deletions: z.array(z.object({ id: idSchema, moveTo: z.string().max(64) })).max(20),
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

  const existing = (await col.stages().find({ userId }).toArray()).map((s) => ({ id: s._id, key: s.key }));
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
    await applyStages(userId, existing, stages, deletions);
  } catch (err) {
    return { ok: false, error: publicMessage(err, "Couldn't save stages", "[settings]") };
  }

  revalidatePath("/pipeline");
  revalidatePath("/leads");
  revalidatePath("/settings/pipeline");
  return { ok: true, message: "Pipeline saved" };
}

/** Applies the edited stage list: updates, creates (in order), then deletions with their leads moved. */
async function applyStages(
  userId: string,
  existing: { id: string; key: string }[],
  stages: z.infer<typeof stagesSchema>["stages"],
  deletions: z.infer<typeof stagesSchema>["deletions"],
) {
  const keys = new Set(existing.map((s) => s.key));
  // Work out every target first, so a bad deletion is refused before anything is written.
  const plan = stages.map((s) => {
    if (s.id) return { ...s, id: s.id, key: "", isNew: false };
    let key = slugify(s.name);
    for (let n = 2; keys.has(key); n++) key = `${slugify(s.name)}_${n}`;
    keys.add(key);
    return { ...s, id: stamp()._id, key, isNew: true };
  });
  const finalIds = plan.map((s) => s.id);
  const moves = deletions.map((d) => {
    // moveTo may reference a stage created in this same save (by index "new:<n>").
    const target = d.moveTo.startsWith("new:") ? finalIds[Number(d.moveTo.slice(4))] : d.moveTo;
    if (!target || !finalIds.includes(target)) throw new PublicError("Pick a stage to move leads into");
    return { from: d.id, to: target };
  });

  const now = new Date();
  for (const [order, s] of plan.entries()) {
    const fields = { name: s.name, color: s.color, isWon: s.isWon, isLost: s.isLost, order, updatedAt: now };
    if (s.isNew) await col.stages().insertOne({ _id: s.id, userId, key: s.key, createdAt: now, ...fields });
    else await col.stages().updateOne({ _id: s.id, userId }, { $set: fields });
  }
  for (const m of moves) {
    await col.leads().updateMany({ userId, stageId: m.from }, { $set: { stageId: m.to, updatedAt: now } });
    await col.stages().deleteOne({ _id: m.from, userId });
  }
}

// ───────────── Tags ─────────────

const tagEditSchema = z.object({
  name: z.string().trim().min(1, "Tag name required").max(40),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, "Invalid color"),
});

export async function saveTag(id: string | null, input: { name: string; color: string }): Promise<ActionResult> {
  const userId = await requireUserId();
  if (id !== null && !isId(id)) return { ok: false, error: "Tag not found" };
  const parsed = tagEditSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const clash = await col.tags().findOne({ userId, name: parsed.data.name, ...(id ? { _id: { $ne: id } } : {}) });
  if (clash) return { ok: false, error: "A tag with that name already exists" };
  if (id) {
    const { matchedCount } = await col.tags().updateOne({ _id: id, userId }, { $set: { ...parsed.data, updatedAt: new Date() } });
    if (!matchedCount) return { ok: false, error: "Tag not found" };
  } else {
    try {
      await col.tags().insertOne({ ...stamp(), userId, ...parsed.data });
    } catch (err) {
      if (isDuplicateKey(err)) return { ok: false, error: "A tag with that name already exists" };
      throw err;
    }
  }
  revalidatePath("/settings/tags");
  revalidatePath("/leads");
  return { ok: true, message: "Tag saved" };
}

export async function deleteTag(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(id)) return { ok: false, error: "Tag not found" };
  const { deletedCount } = await col.tags().deleteOne({ _id: id, userId });
  if (deletedCount) await col.leadTags().deleteMany({ tagId: id });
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
  if (id !== null && !isId(id)) return { ok: false, error: "Field not found" };
  const parsed = customFieldSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { label, type } = parsed.data;
  const options = type === "SELECT" ? splitList(parsed.data.options, /,/) : [];
  if (type === "SELECT" && !options.length) return { ok: false, error: "Add at least one option" };

  if (id) {
    // The key stays stable so existing lead values keep working after a rename.
    const { matchedCount } = await col.customFields().updateOne({ _id: id, userId }, { $set: { label, type, options, updatedAt: new Date() } });
    if (!matchedCount) return { ok: false, error: "Field not found" };
  } else {
    const base = slugify(label);
    let key = base;
    for (let n = 2; await col.customFields().findOne({ userId, key }); n++) key = `${base}_${n}`;
    await col.customFields().insertOne({ ...stamp(), userId, key, label, type, options });
  }
  revalidatePath("/settings/fields");
  return { ok: true, message: "Field saved" };
}

export async function deleteCustomField(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(id)) return { ok: false, error: "Field not found" };
  // Values stay in each lead's customValues JSON, so re-creating the field restores them.
  await col.customFields().deleteOne({ _id: id, userId });
  revalidatePath("/settings/fields");
  return { ok: true, message: "Field deleted" };
}

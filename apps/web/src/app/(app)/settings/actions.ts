"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, AGENT_NAMES, type AiProvider } from "@leadflow/db";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { PublicError, publicMessage } from "@/lib/errors";
import { testProviderKey, PROVIDERS } from "@/lib/ai-providers";
import { rescoreLeads } from "@/lib/rescore";
import { getSettings, requireUserId } from "@/lib/session";
import {
  aiPrefsSchema,
  apiKeySchema,
  hoursSchema,
  outreachSchema,
  passwordSchema,
  profileSchema,
  providerEnum,
  splitList,
  type AiPrefsInput,
  type HoursInput,
  type OutreachInput,
  type PasswordInput,
  type ProfileInput,
} from "@/lib/validation/settings";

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

export async function saveProfile(input: ProfileInput): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const d = parsed.data;
  await getSettings(userId);
  await prisma.settings.update({
    where: { userId },
    data: {
      myName: d.myName || null,
      businessName: d.businessName || null,
      signature: d.signature || null,
      services: d.services || null,
      portfolioLinks: splitList(d.portfolioLinks, /\n/),
      pastResults: d.pastResults || null,
      bookingLink: d.bookingLink || null,
      preferredNiches: splitList(d.preferredNiches, /,/),
      offeredServices: d.offeredServices,
    },
  });
  // Offered services and niches change every lead's score.
  rescoreLeads({ userId }).catch((err) => console.error("[rescore]", err));
  revalidatePath("/settings", "layout");
  return { ok: true, message: "Profile saved" };
}

export async function saveOutreach(input: OutreachInput): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = outreachSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  await getSettings(userId);
  await prisma.settings.update({ where: { userId }, data: parsed.data });
  revalidatePath("/settings", "layout");
  return { ok: true, message: "Outreach settings saved" };
}

export async function saveHours(input: HoursInput): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = hoursSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { quietStart, quietEnd, ...rest } = parsed.data;
  await getSettings(userId);
  await prisma.settings.update({
    where: { userId },
    data: { ...rest, quietStart: quietStart || null, quietEnd: quietEnd || null },
  });
  revalidatePath("/settings", "layout");
  return { ok: true, message: "Working hours saved" };
}

// ───────────── AI providers ─────────────

/** Saves (or replaces) a provider key. The key is tested first so typos are caught immediately. */
export async function saveApiKey(input: { provider: AiProvider; apiKey: string }): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = apiKeySchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { provider, apiKey } = parsed.data;

  const test = await testProviderKey(provider, apiKey);
  const data = {
    ciphertext: encryptSecret(apiKey),
    last4: apiKey.slice(-4),
    lastTestedAt: new Date(),
    lastTestOk: test.ok,
    lastTestMsg: test.message,
  };
  await prisma.apiKey.upsert({
    where: { userId_provider: { userId, provider } },
    update: data,
    create: { userId, provider, ...data },
  });
  revalidatePath("/settings/ai");
  return test.ok
    ? { ok: true, message: `${PROVIDERS[provider].label} key saved and verified.` }
    : { ok: false, error: `Key saved, but the test failed: ${test.message}` };
}

export async function deleteApiKey(provider: AiProvider): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!providerEnum.safeParse(provider).success) return { ok: false, error: "Unknown provider" };
  await prisma.apiKey.deleteMany({ where: { userId, provider } });
  revalidatePath("/settings/ai");
  return { ok: true, message: "Key removed" };
}

export async function testApiKey(
  provider: AiProvider,
): Promise<{ ok: boolean; message: string; models: string[] }> {
  const userId = await requireUserId();
  if (!providerEnum.safeParse(provider).success) return { ok: false, message: "Unknown provider", models: [] };
  const row = await prisma.apiKey.findUnique({ where: { userId_provider: { userId, provider } } });
  if (!row) return { ok: false, message: "No key saved yet.", models: [] };

  let key: string;
  try {
    key = decryptSecret(row.ciphertext);
  } catch {
    return { ok: false, message: "Saved key can't be decrypted (ENCRYPTION_KEY changed?). Please re-enter it.", models: [] };
  }
  const result = await testProviderKey(provider, key);
  await prisma.apiKey.update({
    where: { id: row.id },
    data: { lastTestedAt: new Date(), lastTestOk: result.ok, lastTestMsg: result.message },
  });
  revalidatePath("/settings/ai");
  return result;
}

export async function saveAiPrefs(input: AiPrefsInput): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = aiPrefsSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { defaultProvider, defaultModels, agentOverrides, monthlyBudgetUsd, budgetHardStop } = parsed.data;

  // Keep only known agents with an actual override.
  const overrides = Object.fromEntries(
    Object.entries(agentOverrides).filter(
      ([agent, o]) => (AGENT_NAMES as readonly string[]).includes(agent) && (o.provider || o.model),
    ),
  );

  await getSettings(userId);
  await prisma.settings.update({
    where: { userId },
    data: {
      defaultProvider,
      defaultModels,
      agentOverrides: overrides,
      monthlyBudgetUsd: monthlyBudgetUsd === "" ? null : monthlyBudgetUsd,
      budgetHardStop,
    },
  });
  revalidatePath("/settings/ai");
  return { ok: true, message: "AI preferences saved" };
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

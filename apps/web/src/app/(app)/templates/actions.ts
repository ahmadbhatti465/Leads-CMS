"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { requireUserId } from "@/lib/session";
import { templateSchema, type TemplateInput } from "@/lib/validation/templates";

export async function saveTemplate(id: string | null, input: TemplateInput): Promise<ActionResult<{ id: string }>> {
  const userId = await requireUserId();
  const parsed = templateSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const data = { ...parsed.data, subject: parsed.data.subject || null };
  let saved: { id: string };
  if (id) {
    const { count } = await prisma.template.updateMany({ where: { id, userId }, data });
    if (!count) return fail("Template not found");
    saved = { id };
  } else {
    saved = await prisma.template.create({ data: { ...data, userId }, select: { id: true } });
  }
  revalidatePath("/templates");
  return { ok: true, message: "Template saved", data: saved };
}

export async function deleteTemplate(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  await prisma.template.deleteMany({ where: { id, userId } });
  revalidatePath("/templates");
  return { ok: true, message: "Template deleted" };
}

export async function duplicateTemplate(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const t = await prisma.template.findFirst({ where: { id, userId } });
  if (!t) return fail("Template not found");
  await prisma.template.create({
    data: { userId, name: `${t.name} (copy)`, kind: t.kind, subject: t.subject, body: t.body, language: t.language, isActive: t.isActive },
  });
  revalidatePath("/templates");
  return { ok: true, message: "Template duplicated" };
}

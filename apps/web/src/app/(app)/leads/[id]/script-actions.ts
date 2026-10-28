"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, type Prisma } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { getSettings, requireUserId } from "@/lib/session";
import { fillTemplate, valuesForLead } from "@/lib/templates";

async function ownedScript(userId: string, scriptId: string) {
  return prisma.script.findFirst({ where: { id: scriptId, lead: { userId } } });
}

const editSchema = z.object({
  subjects: z.array(z.string().trim().max(200)).max(6),
  body: z.string().trim().min(1, "The script can't be empty").max(20_000),
  asNewVersion: z.boolean(),
});

/** Saves an edited script, either in place or as a new version (the original is kept). */
export async function saveScriptEdit(scriptId: string, input: z.input<typeof editSchema>): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const script = await ownedScript(userId, scriptId);
  if (!script) return fail("Script not found");
  const content = { ...(script.content as Record<string, unknown>), subjects: parsed.data.subjects.filter(Boolean), body: parsed.data.body };

  if (parsed.data.asNewVersion) {
    const latest = await prisma.script.findFirst({
      where: { leadId: script.leadId, kind: script.kind, sequence: script.sequence },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    await prisma.script.create({
      data: {
        leadId: script.leadId,
        kind: script.kind,
        sequence: script.sequence,
        title: script.title,
        tone: script.tone,
        language: script.language,
        version: (latest?.version ?? 0) + 1,
        content: content as Prisma.InputJsonValue,
        provider: "manual edit",
      },
    });
  } else {
    await prisma.script.update({ where: { id: scriptId }, data: { content: content as Prisma.InputJsonValue } });
  }
  revalidatePath(`/leads/${script.leadId}`);
  return { ok: true, message: parsed.data.asNewVersion ? "Saved as a new version" : "Script saved" };
}

export async function markScriptUsed(scriptId: string, used: boolean): Promise<ActionResult> {
  const userId = await requireUserId();
  const script = await ownedScript(userId, scriptId);
  if (!script) return fail("Script not found");
  await prisma.script.update({ where: { id: scriptId }, data: { usedAt: used ? new Date() : null } });
  revalidatePath(`/leads/${script.leadId}`);
  return { ok: true, message: used ? "Marked as used" : "Unmarked" };
}

export async function deleteScript(scriptId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const script = await ownedScript(userId, scriptId);
  if (!script) return fail("Script not found");
  await prisma.script.delete({ where: { id: scriptId } });
  revalidatePath(`/leads/${script.leadId}`);
  return { ok: true, message: "Version deleted" };
}

/** Fills a template for a lead and saves it as a script. Free — no AI involved. */
export async function scriptFromTemplate(leadId: string, templateId: string): Promise<ActionResult<{ missing: string[] }>> {
  const userId = await requireUserId();
  const [lead, template, settings, audit] = await Promise.all([
    prisma.lead.findFirst({ where: { id: leadId, userId, deletedAt: null } }),
    prisma.template.findFirst({ where: { id: templateId, userId } }),
    getSettings(userId),
    prisma.audit.findFirst({ where: { leadId, status: "DONE" }, orderBy: { createdAt: "desc" }, select: { hook: true } }),
  ]);
  if (!lead || !template) return fail("Not found");
  const values = valuesForLead(lead, settings, audit?.hook);
  const body = fillTemplate(template.body, values);
  const subject = template.subject ? fillTemplate(template.subject, values) : null;
  const latest = await prisma.script.findFirst({
    where: { leadId, kind: template.kind, sequence: null },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  await prisma.script.create({
    data: {
      leadId,
      kind: template.kind,
      version: (latest?.version ?? 0) + 1,
      title: template.name,
      language: template.language,
      content: { subjects: subject ? [subject.text] : [], body: body.text, data: { templateId } },
      provider: "template",
    },
  });
  revalidatePath(`/leads/${leadId}`);
  const missing = [...new Set([...body.missing, ...(subject?.missing ?? [])])];
  return {
    ok: true,
    message: missing.length ? `Created — fill in: ${missing.join(", ")}` : "Created from template",
    data: { missing },
  };
}

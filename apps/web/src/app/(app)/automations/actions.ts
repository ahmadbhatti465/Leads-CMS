"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fail, type ActionResult } from "@/lib/action-result";
import { AUTOMATION_IDS } from "@/lib/automations/definitions";
import { runAutomation } from "@/lib/automations/run";
import { publicMessage } from "@/lib/errors";
import { requireUserId } from "@/lib/session";

/** Starts one n8n lead finder with the settings from its form. */
export async function startAutomation(id: string, settings: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsedId = z.enum(AUTOMATION_IDS).safeParse(id);
  if (!parsedId.success) return fail("Unknown automation");
  try {
    const run = await runAutomation(userId, parsedId.data, settings);
    revalidatePath("/automations");
    return { ok: true, message: `${run.title} started in n8n. New leads appear in Leads, tagged “${run.tag}”, within a few minutes.` };
  } catch (err) {
    return fail(publicMessage(err, "Couldn't start the automation", "[automations]"));
  }
}

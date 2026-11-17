import "server-only";
import { col, type LeadSocialDoc, type PipelineStageDoc, type TagDoc } from "@leadflow/db";

/** The user's stages by id. */
export async function stagesById(userId: string): Promise<Map<string, PipelineStageDoc>> {
  const stages = await col.stages().find({ userId }).toArray();
  return new Map(stages.map((s) => [s._id, s]));
}

/** Tags of each lead, sorted by name. */
export async function tagsByLead(leadIds: string[]): Promise<Map<string, TagDoc[]>> {
  const out = new Map<string, TagDoc[]>();
  if (!leadIds.length) return out;
  const links = await col.leadTags().find({ leadId: { $in: leadIds } }).toArray();
  const tags = new Map((await col.tags().find({ _id: { $in: [...new Set(links.map((l) => l.tagId))] } }).toArray()).map((t) => [t._id, t]));
  for (const link of links) {
    const tag = tags.get(link.tagId);
    if (tag) out.set(link.leadId, [...(out.get(link.leadId) ?? []), tag]);
  }
  for (const list of out.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/** Social links of each lead, sorted by platform. */
export async function socialsByLead(leadIds: string[]): Promise<Map<string, LeadSocialDoc[]>> {
  const out = new Map<string, LeadSocialDoc[]>();
  if (!leadIds.length) return out;
  const socials = await col.socials().find({ leadId: { $in: leadIds } }).sort({ platform: 1 }).toArray();
  for (const s of socials) out.set(s.leadId, [...(out.get(s.leadId) ?? []), s]);
  return out;
}

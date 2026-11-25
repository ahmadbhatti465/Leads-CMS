import type { Metadata } from "next";
import { col } from "@leadflow/db";
import { requireUserId } from "@/lib/session";
import { TagsEditor } from "./tags-editor";

export const metadata: Metadata = { title: "Tags" };

export default async function TagsSettingsPage() {
  const userId = await requireUserId();
  const [tagDocs, deletedLeads] = await Promise.all([
    col.tags().find({ userId }).sort({ name: 1 }).toArray(),
    col.leads().find({ userId, deletedAt: { $ne: null } }, { projection: { _id: 1 } }).toArray(),
  ]);
  // Count only leads still in the list (deleted leads keep their tag links).
  const counts = await col
    .leadTags()
    .aggregate<{ _id: string; n: number }>([
      { $match: { tagId: { $in: tagDocs.map((t) => t._id) }, leadId: { $nin: deletedLeads.map((l) => l._id) } } },
      { $group: { _id: "$tagId", n: { $sum: 1 } } },
    ])
    .toArray();
  const tags = tagDocs.map((t) => ({
    id: t._id,
    name: t.name,
    color: t.color,
    _count: { leads: counts.find((c) => c._id === t._id)?.n ?? 0 },
  }));
  return <TagsEditor tags={tags.map(({ _count, ...t }) => ({ ...t, count: _count.leads }))} />;
}

import type { Metadata } from "next";
import { prisma } from "@leadflow/db";
import { requireUserId } from "@/lib/session";
import { TagsEditor } from "./tags-editor";

export const metadata: Metadata = { title: "Tags" };

export default async function TagsSettingsPage() {
  const userId = await requireUserId();
  const tags = await prisma.tag.findMany({
    where: { userId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true, _count: { select: { leads: true } } },
  });
  return <TagsEditor tags={tags.map(({ _count, ...t }) => ({ ...t, count: _count.leads }))} />;
}

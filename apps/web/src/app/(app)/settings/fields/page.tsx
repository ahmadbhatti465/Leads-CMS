import type { Metadata } from "next";
import { prisma } from "@leadflow/db";
import { requireUserId } from "@/lib/session";
import { FieldsEditor } from "./fields-editor";

export const metadata: Metadata = { title: "Custom fields" };

export default async function FieldsSettingsPage() {
  const userId = await requireUserId();
  const fields = await prisma.customField.findMany({
    where: { userId },
    orderBy: { label: "asc" },
    select: { id: true, key: true, label: true, type: true, options: true },
  });
  return <FieldsEditor fields={fields} />;
}

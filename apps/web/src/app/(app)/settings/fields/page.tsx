import type { Metadata } from "next";
import { col } from "@leadflow/db";
import { requireUserId } from "@/lib/session";
import { FieldsEditor } from "./fields-editor";

export const metadata: Metadata = { title: "Custom fields" };

export default async function FieldsSettingsPage() {
  const userId = await requireUserId();
  const fields = (await col.customFields().find({ userId }).sort({ label: 1 }).toArray()).map((f) => ({
    id: f._id,
    key: f.key,
    label: f.label,
    type: f.type,
    options: f.options ?? [],
  }));
  return <FieldsEditor fields={fields} />;
}

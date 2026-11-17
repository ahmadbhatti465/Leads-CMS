import type { Metadata } from "next";
import { col } from "@leadflow/db";
import { doNotContactMatches } from "@/lib/dnc";
import { getSettings, requireUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";
import { DncManager } from "./dnc-manager";

export const metadata: Metadata = { title: "Do not contact" };

export default async function DncPage() {
  const userId = await requireUserId();
  const [settings, entries, leads] = await Promise.all([
    getSettings(userId),
    col.doNotContact().find({ userId }).sort({ createdAt: -1 }).toArray().then((l) => l.map(({ _id, ...e }) => ({ id: _id, ...e }))),
    col
      .leads()
      .find({ userId, deletedAt: null }, { projection: { name: 1, email: 1, phone: 1, websiteDomain: 1 } })
      .toArray()
      .then((l) => l.map(({ _id, ...lead }) => ({ id: _id, ...lead }))),
  ]);
  const matched = await doNotContactMatches(userId, leads);
  return (
    <DncManager
      entries={entries.map((e) => ({ id: e.id, kind: e.kind, value: e.value, reason: e.reason, added: formatDate(e.createdAt, settings.timezone) }))}
      matchedLeads={leads.filter((l) => matched.has(l.id)).map((l) => ({ id: l.id, name: l.name }))}
    />
  );
}

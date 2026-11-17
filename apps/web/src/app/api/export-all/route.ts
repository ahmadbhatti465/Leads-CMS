import { NextResponse } from "next/server";
import { col } from "@leadflow/db";
import { getUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * "Export all data": everything you've entered in LeadFlow as one JSON file.
 * The password hash is never included.
 */
export async function GET() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const leadIds = (await col.leads().find({ userId }, { projection: { _id: 1 } }).toArray()).map((l) => l._id);
  const ofLeads = { leadId: { $in: leadIds } };
  const [user, settings, stages, tags, customFields, leadDocs, socials, leadTags, interactions, meetings, deals, dnc] = await Promise.all([
    col.users().findOne({ _id: userId }, { projection: { email: 1, name: 1, createdAt: 1 } }),
    col.settings().findOne({ userId }),
    col.stages().find({ userId }).toArray(),
    col.tags().find({ userId }).toArray(),
    col.customFields().find({ userId }).toArray(),
    col.leads().find({ userId }).toArray(),
    col.socials().find(ofLeads).toArray(),
    col.leadTags().find(ofLeads).toArray(),
    col.interactions().find(ofLeads).toArray(),
    col.meetings().find(ofLeads).toArray(),
    col.deals().find(ofLeads).toArray(),
    col.doNotContact().find({ userId }).toArray(),
  ]);
  const leads = leadDocs.map((l) => ({
    ...l,
    socials: socials.filter((s) => s.leadId === l._id),
    tags: leadTags.filter((t) => t.leadId === l._id).map((t) => ({ tagId: t.tagId })),
  }));

  const body = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: "LeadFlow",
      version: 1,
      user,
      settings,
      stages,
      tags,
      customFields,
      leads,
      interactions,
      meetings,
      deals,
      doNotContact: dnc,
    },
    null,
    2,
  );
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="leadflow-export-${date}.json"`,
      "Cache-Control": "no-store",
    },
  });
}

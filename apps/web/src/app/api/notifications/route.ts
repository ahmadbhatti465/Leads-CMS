import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { isSameOrigin } from "@/lib/http";
import { getUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Latest notifications + unread count (polled by the bell). */
export async function GET() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return NextResponse.json({
    unread,
    items: items.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, read: !!n.readAt, createdAt: n.createdAt })),
  });
}

/** Mark notifications as read: { ids: [...] } or { all: true }. */
export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = z.object({ ids: z.array(z.string()).max(500).optional(), all: z.boolean().optional() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  await prisma.notification.updateMany({
    where: { userId, readAt: null, ...(parsed.data.all ? {} : { id: { in: parsed.data.ids ?? [] } }) },
    data: { readAt: new Date() },
  });
  return NextResponse.json({ ok: true });
}

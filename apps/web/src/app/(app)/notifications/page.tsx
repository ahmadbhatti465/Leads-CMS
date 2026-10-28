import type { Metadata } from "next";
import Link from "next/link";
import { Settings2 } from "lucide-react";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getSettings, requireUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { MarkAllRead } from "./mark-all-read";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const userId = await requireUserId();
  const [settings, items] = await Promise.all([
    getSettings(userId),
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 200 }),
  ]);
  return (
    <>
      <PageHeader
        title="Notifications"
        actions={
          <>
            <MarkAllRead disabled={!items.some((n) => !n.readAt)} />
            <Button variant="outline" size="sm" asChild>
              <Link href="/settings/notifications">
                <Settings2 /> Settings
              </Link>
            </Button>
          </>
        }
      />
      <Card>
        <CardContent className="divide-y">
          {items.map((n) => {
            const inner = (
              <div className="flex gap-3 py-3">
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-muted" : "bg-primary")} />
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm", !n.readAt && "font-medium")}>{n.title}</p>
                  {n.body && <p className="text-sm whitespace-pre-line text-muted-foreground">{n.body}</p>}
                  <p className="text-xs text-muted-foreground">{formatDate(n.createdAt, settings.timezone, true)}</p>
                </div>
              </div>
            );
            return n.link ? (
              <Link key={n.id} href={n.link} className="block hover:bg-accent/40">
                {inner}
              </Link>
            ) : (
              <div key={n.id}>{inner}</div>
            );
          })}
          {items.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No notifications yet.</p>}
        </CardContent>
      </Card>
    </>
  );
}

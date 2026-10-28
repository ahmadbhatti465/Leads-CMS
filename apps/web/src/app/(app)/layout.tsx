import { prisma } from "@leadflow/db";
import { NotificationBell } from "@/components/app-shell/notification-bell";
import { AppShell } from "@/components/app-shell/shell";
import { requireUserId } from "@/lib/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const userId = await requireUserId();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true } });

  return (
    <AppShell user={{ name: user.name ?? "", email: user.email }} headerRight={<NotificationBell />}>
      {children}
    </AppShell>
  );
}

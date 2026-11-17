import { redirect } from "next/navigation";
import { col } from "@leadflow/db";
import { AppShell } from "@/components/app-shell/shell";
import { requireUserId } from "@/lib/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const userId = await requireUserId();
  const user = await col.users().findOne({ _id: userId }, { projection: { name: 1, email: 1 } });
  if (!user) redirect("/login");

  return (
    <AppShell user={{ name: user.name ?? "", email: user.email }}>
      {children}
    </AppShell>
  );
}

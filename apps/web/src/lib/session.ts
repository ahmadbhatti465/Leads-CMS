import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { prisma } from "@leadflow/db";
import { auth } from "@/auth";
import { loadSettings } from "@/lib/settings";

/**
 * The signed-in user's id if the session is still valid, else null. The JWT may outlive the user row
 * (e.g. after a DB reset), and a password change invalidates every session issued before it.
 */
export const getUserId = cache(async (): Promise<string | null> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, sessionVersion: true } });
  if (!user || user.sessionVersion !== (session.sessionVersion ?? 0)) return null;
  return user.id;
});

/** Returns the signed-in user's id, or redirects to /login. Use in pages and server actions. */
export const requireUserId = cache(async (): Promise<string> => {
  const id = await getUserId();
  if (!id) redirect("/login");
  return id;
});

/** Loads the user's settings row, creating it with defaults on first access. */
export const getSettings = cache(loadSettings);

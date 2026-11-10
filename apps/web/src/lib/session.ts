import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { prisma } from "@leadflow/db";
import { auth } from "@/auth";
import { loadSettings } from "@/lib/settings";

/** Returns the signed-in user's id, or redirects to /login. Use in pages and server actions. */
export const requireUserId = cache(async (): Promise<string> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) redirect("/login");
  // The JWT may outlive the user row (e.g. after a DB reset).
  const exists = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!exists) redirect("/login");
  return id;
});

/** Same as requireUserId but returns null instead of redirecting (for route handlers). */
export const getUserId = cache(async (): Promise<string | null> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  const exists = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  return exists ? id : null;
});

/** Loads the user's settings row, creating it with defaults on first access. */
export const getSettings = cache(loadSettings);

import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { col } from "@leadflow/db";
import { auth } from "@/auth";
import { loadSettings } from "@/lib/settings";

/**
 * The signed-in user's id if the session is still valid, else null. The JWT may outlive the user row
 * (e.g. after a DB reset), and a password change invalidates every session issued before it.
 */
export const getUserId = cache(async (): Promise<string | null> => {
  // If the session can't be read (e.g. invalid cookie, missing AUTH_SECRET), treat as unsigned-in
  // so the login page still renders instead of throwing a 500.
  const session = await auth().catch(() => null);
  const id = session?.user?.id;
  if (!id) return null;
  // If the database can't be reached, treat as unsigned-in instead of crashing.
  const user = await col.users()
    .findOne({ _id: id }, { projection: { sessionVersion: 1 } })
    .catch(() => null);
  if (!user || (user.sessionVersion ?? 0) !== (session.sessionVersion ?? 0)) return null;
  return user._id;
});

/** Returns the signed-in user's id, or redirects to /login. Use in pages and server actions. */
export const requireUserId = cache(async (): Promise<string> => {
  const id = await getUserId();
  if (!id) redirect("/login");
  return id;
});

/** Loads the user's settings row, creating it with defaults on first access. */
export const getSettings = cache(loadSettings);

"use server";

import { timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { z } from "zod";
import { col, createOwner, isDuplicateKey } from "@leadflow/db";
import { signIn, signOut } from "@/auth";

/** `values`: what was typed (never passwords), so the form keeps it after an error. */
export type FormState = { error?: string; values?: Record<string, string> } | undefined;

function typed(formData: FormData, ...names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((n) => [n, String(formData.get(n) ?? "")]));
}

function setupTokenMatches(value: FormDataEntryValue | null) {
  const expected = process.env.SETUP_TOKEN;
  if (!expected) return true;
  const given = Buffer.from(typeof value === "string" ? value : "");
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

function safeRedirect(target: FormDataEntryValue | null) {
  const value = typeof target === "string" ? target : "/";
  // Only allow same-site relative paths. Browsers read "/\evil.com" like "//evil.com", so no backslashes.
  return value.startsWith("/") && !value.startsWith("//") && !value.includes("\\") ? value : "/";
}

export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await signIn("credentials", {
      email: formData.get("email"),
      password: formData.get("password"),
      redirectTo: safeRedirect(formData.get("callbackUrl")),
    });
  } catch (err) {
    if (err instanceof AuthError) return { error: "Wrong email or password.", values: typed(formData, "email") };
    throw err; // NEXT_REDIRECT on success
  }
}

const setupSchema = z
  .object({
    name: z.string().trim().min(1, "Enter your name").max(100),
    email: z.email("Enter a valid email").transform((e) => e.toLowerCase()),
    password: z.string().min(10, "Use at least 10 characters").max(200),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { message: "Passwords don't match", path: ["confirm"] });

/**
 * Inserts the one-time setup lock. A lock left behind with no users (e.g. the users were deleted by
 * hand) is stale and is replaced.
 */
async function takeSetupLock(): Promise<boolean> {
  const key = "first-run-setup";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await col.locks().insertOne({ _id: key, createdAt: new Date() });
      return true;
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      const stale = (await col.users().countDocuments()) === 0;
      if (!stale) return false;
      await col.locks().deleteOne({ _id: key, createdAt: { $lt: new Date(Date.now() - 60_000) } });
    }
  }
  return false;
}

/** First-run only: creates the owner account. Disabled once any user exists. */
export async function setupOwner(_prev: FormState, formData: FormData): Promise<FormState> {
  if ((await col.users().estimatedDocumentCount()) > 0) redirect("/login");
  // On a public server, SETUP_TOKEN stops a stranger from claiming the owner account before you do.
  const values = typed(formData, "name", "email");
  if (!setupTokenMatches(formData.get("setupToken"))) return { error: "Wrong setup token (see SETUP_TOKEN in your .env).", values };
  const parsed = setupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input", values };
  const { name, email, password } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 12);

  // Only one request can insert the setup lock, so two simultaneous setups can't both create an owner.
  if (!(await takeSetupLock())) redirect("/login");
  if ((await col.users().countDocuments()) > 0) redirect("/login");
  await createOwner({ name, email, passwordHash });

  try {
    await signIn("credentials", { email, password, redirectTo: "/leads" });
  } catch (err) {
    if (err instanceof AuthError) return { error: "Account created, but sign-in failed. Try logging in." };
    throw err;
  }
}

export async function logout() {
  await signOut({ redirectTo: "/login" });
}

"use server";

import { timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { AuthError, CredentialsSignin } from "next-auth";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma, DEFAULT_STAGES, DEFAULT_MODELS } from "@leadflow/db";
import { signIn, signOut } from "@/auth";

export type FormState = { error?: string } | undefined;

function setupTokenMatches(value: FormDataEntryValue | null) {
  const expected = process.env.SETUP_TOKEN;
  if (!expected) return true;
  const given = Buffer.from(typeof value === "string" ? value : "");
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

function safeRedirect(target: FormDataEntryValue | null) {
  const value = typeof target === "string" ? target : "/";
  // Only allow same-site relative paths.
  return value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await signIn("credentials", {
      email: formData.get("email"),
      password: formData.get("password"),
      redirectTo: safeRedirect(formData.get("callbackUrl")),
    });
  } catch (err) {
    if (err instanceof CredentialsSignin && err.code === "rate_limited") {
      return { error: "Too many failed attempts. Wait 15 minutes and try again." };
    }
    if (err instanceof AuthError) return { error: "Wrong email or password." };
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

/** First-run only: creates the owner account. Disabled once any user exists. */
export async function setupOwner(_prev: FormState, formData: FormData): Promise<FormState> {
  if ((await prisma.user.count()) > 0) redirect("/login");
  // On a public server, SETUP_TOKEN stops a stranger from claiming the owner account before you do.
  if (!setupTokenMatches(formData.get("setupToken"))) return { error: "Wrong setup token (see SETUP_TOKEN in your .env)." };
  const parsed = setupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const { name, email, password } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 12);

  // A lock + re-check inside the transaction, so two simultaneous setups can't both create an owner.
  const created = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(724501)`; // returns void: $queryRaw can't read it
    if ((await tx.user.count()) > 0) return false;
    await tx.user.create({
      data: {
        name,
        email,
        passwordHash,
        role: "OWNER",
        settings: { create: { myName: name, defaultModels: DEFAULT_MODELS } },
        stages: { create: DEFAULT_STAGES.map((s, order) => ({ ...s, order })) },
      },
    });
    return true;
  });
  if (!created) redirect("/login");

  try {
    await signIn("credentials", { email, password, redirectTo: "/settings/profile" });
  } catch (err) {
    if (err instanceof AuthError) return { error: "Account created, but sign-in failed. Try logging in." };
    throw err;
  }
}

export async function logout() {
  await signOut({ redirectTo: "/login" });
}

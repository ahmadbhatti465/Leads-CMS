import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { prisma } from "@leadflow/db";
import { auth } from "@/auth";
import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if ((await prisma.user.count()) === 0) redirect("/setup");
  if ((await auth())?.user) redirect("/");
  const { callbackUrl } = await searchParams;
  const target = typeof callbackUrl === "string" ? new URL(callbackUrl, "http://x").pathname : undefined;

  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">Welcome back</h1>
      <p className="mb-5 text-sm text-muted-foreground">Sign in to your LeadFlow workspace.</p>
      <AuthForm mode="login" callbackUrl={target} />
    </>
  );
}

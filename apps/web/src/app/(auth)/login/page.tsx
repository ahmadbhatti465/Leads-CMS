import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { col } from "@leadflow/db";
import { getUserId } from "@/lib/session";
import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  // If the database can't be reached (e.g. DATABASE_URL points at localhost on
  // a hosted deployment), show a clear error instead of a 500 crash.
  let hasUsers = false;
  try {
    hasUsers = (await col.users().estimatedDocumentCount()) > 0;
  } catch {
    return (
      <>
        <h1 className="mb-1 text-lg font-semibold">Database not reachable</h1>
        <p className="mb-5 text-sm text-destructive">
          LeadFlow could not connect to its database. Check DATABASE_URL in your
          hosting environment — it must point at a reachable MongoDB server, not
          localhost.
        </p>
      </>
    );
  }
  if (!hasUsers) redirect("/setup");
  // getUserId (not auth()) so a session revoked by a password change isn't bounced back to "/".
  if (await getUserId()) redirect("/");
  const { callbackUrl } = await searchParams;
  // Keep only the path and query of the page to return to (never another site).
  const back = typeof callbackUrl === "string" ? new URL(callbackUrl, "http://x") : null;
  const target = back ? back.pathname + back.search : undefined;

  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">Welcome back</h1>
      <p className="mb-5 text-sm text-muted-foreground">Sign in to your LeadFlow workspace.</p>
      <AuthForm mode="login" callbackUrl={target} />
    </>
  );
}

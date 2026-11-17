import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { col } from "@leadflow/db";
import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Set up" };
// Must check the database on every request (and never at build time, when there is no database).
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  // Setup is only available until the first (owner) account exists.
  if ((await col.users().estimatedDocumentCount()) > 0) redirect("/login");

  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">Create your owner account</h1>
      <p className="mb-5 text-sm text-muted-foreground">
        This is a one-time setup. Your data stays in your own database.
      </p>
      <AuthForm mode="setup" needsSetupToken={!!process.env.SETUP_TOKEN} />
    </>
  );
}

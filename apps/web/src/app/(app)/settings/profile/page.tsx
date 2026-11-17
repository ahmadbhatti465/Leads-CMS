import type { Metadata } from "next";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = { title: "Account" };

export default async function ProfileSettingsPage({ searchParams }: PageProps<"/settings/profile">) {
  const passwordChanged = (await searchParams).password === "changed";
  return <PasswordForm changed={passwordChanged} />;
}

import type { Metadata } from "next";
import { getSettings, requireUserId } from "@/lib/session";
import { isServiceKey } from "@/lib/services";
import { PasswordForm } from "./password-form";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Profile settings" };

export default async function ProfileSettingsPage({ searchParams }: PageProps<"/settings/profile">) {
  const s = await getSettings(await requireUserId());
  const passwordChanged = (await searchParams).password === "changed";
  return (
    <>
    <ProfileForm
      defaults={{
        myName: s.myName ?? "",
        businessName: s.businessName ?? "",
        signature: s.signature ?? "",
        services: s.services ?? "",
        portfolioLinks: s.portfolioLinks.join("\n"),
        pastResults: s.pastResults ?? "",
        bookingLink: s.bookingLink ?? "",
        preferredNiches: s.preferredNiches.join(", "),
        offeredServices: s.offeredServices.filter(isServiceKey),
      }}
    />
    <PasswordForm changed={passwordChanged} />
    </>
  );
}

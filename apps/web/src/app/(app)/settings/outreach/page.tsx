import type { Metadata } from "next";
import { getSettings, requireUserId } from "@/lib/session";
import { OutreachForm } from "./outreach-form";

export const metadata: Metadata = { title: "Outreach settings" };

export default async function OutreachSettingsPage() {
  const s = await getSettings(await requireUserId());
  return (
    <OutreachForm
      defaults={{
        dailyEmailLimit: s.dailyEmailLimit,
        optOutFooterEnabled: s.optOutFooterEnabled,
        optOutFooterText: s.optOutFooterText,
        defaultCountry: s.defaultCountry,
        autoTriage: s.autoTriage,
        deepAuditMinScore: s.deepAuditMinScore,
        deepAuditAi: s.deepAuditAi,
      }}
    />
  );
}

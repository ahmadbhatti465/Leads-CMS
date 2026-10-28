import type { Metadata } from "next";
import { getSettings, requireUserId } from "@/lib/session";
import { HoursForm } from "./hours-form";

export const metadata: Metadata = { title: "Working hours" };

export default async function HoursSettingsPage() {
  const s = await getSettings(await requireUserId());
  return (
    <HoursForm
      timezones={Intl.supportedValuesOf("timeZone")}
      defaults={{
        timezone: s.timezone,
        workStartHour: s.workStartHour,
        workEndHour: s.workEndHour,
        workDays: s.workDays,
        quietStart: s.quietStart ?? "",
        quietEnd: s.quietEnd ?? "",
      }}
    />
  );
}

import type { Metadata } from "next";
import { getSettings, requireUserId } from "@/lib/session";
import { RegionForm } from "./region-form";

export const metadata: Metadata = { title: "Region" };

export default async function RegionSettingsPage() {
  const s = await getSettings(await requireUserId());
  return <RegionForm timezones={Intl.supportedValuesOf("timeZone")} defaults={{ timezone: s.timezone, defaultCountry: s.defaultCountry }} />;
}

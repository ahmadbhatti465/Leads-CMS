"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export const SETTINGS_SECTIONS = [
  { href: "/settings/profile", label: "Profile" },
  { href: "/settings/ai", label: "AI providers" },
  { href: "/settings/outreach", label: "Outreach" },
  { href: "/settings/hours", label: "Working hours" },
  { href: "/settings/notifications", label: "Notifications" },
  { href: "/settings/integrations", label: "Integrations (n8n)" },
  { href: "/settings/pipeline", label: "Pipeline stages" },
  { href: "/settings/tags", label: "Tags" },
  { href: "/settings/fields", label: "Custom fields" },
  { href: "/settings/dnc", label: "Do not contact" },
  { href: "/settings/data", label: "Backup & export" },
];

export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav className="-mx-4 flex gap-1 overflow-x-auto px-4 lg:mx-0 lg:w-48 lg:shrink-0 lg:flex-col lg:px-0">
      {SETTINGS_SECTIONS.map((s) => (
        <Link
          key={s.href}
          href={s.href}
          className={cn(
            "rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground",
            pathname === s.href && "bg-accent text-foreground",
          )}
        >
          {s.label}
        </Link>
      ))}
    </nav>
  );
}

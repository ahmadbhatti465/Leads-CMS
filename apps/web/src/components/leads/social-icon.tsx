import { cn } from "@/lib/utils";

/** Platform metadata. Brand logos aren't bundled, so platforms render as small colored monograms. */
export const SOCIAL_META: Record<string, { label: string; short: string; color: string }> = {
  INSTAGRAM: { label: "Instagram", short: "IG", color: "#E1306C" },
  FACEBOOK: { label: "Facebook", short: "f", color: "#1877F2" },
  LINKEDIN: { label: "LinkedIn", short: "in", color: "#0A66C2" },
  X: { label: "X / Twitter", short: "X", color: "#111111" },
  TIKTOK: { label: "TikTok", short: "TT", color: "#25F4EE" },
  YOUTUBE: { label: "YouTube", short: "YT", color: "#FF0000" },
  WHATSAPP: { label: "WhatsApp", short: "WA", color: "#25D366" },
  OTHER: { label: "Link", short: "↗", color: "#64748b" },
};

export function socialMeta(platform: string | null | undefined) {
  return SOCIAL_META[(platform ?? "OTHER").toUpperCase()] ?? SOCIAL_META.OTHER;
}

export function SocialIcon({ platform, className }: { platform: string; className?: string }) {
  const meta = socialMeta(platform);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white",
        platform.toUpperCase() === "TIKTOK" && "text-black",
        className,
      )}
      style={{ backgroundColor: meta.color }}
    >
      {meta.short}
    </span>
  );
}

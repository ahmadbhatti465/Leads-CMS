/**
 * Links built from data we don't control (scanned websites, booking webhooks, AI output) are only
 * rendered as links when they are plain http(s) URLs. Anything else (javascript:, data:, odd schemes)
 * returns null and is shown as text. Safe to use in client components.
 */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

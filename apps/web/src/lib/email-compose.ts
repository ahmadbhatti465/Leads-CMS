/** Email helpers shared by the browser and server. LeadFlow never sends email — these only build links/text. */

/** Final email body: draft + signature + optional opt-out line (each added only once). */
export function composeEmailBody(
  body: string,
  opts: { signature?: string | null; optOut?: string | null; addSignature: boolean; addOptOut: boolean },
) {
  let out = body.trimEnd();
  if (opts.addSignature && opts.signature?.trim() && !out.includes(opts.signature.trim())) out += `\n\n${opts.signature.trim()}`;
  if (opts.addOptOut && opts.optOut?.trim() && !out.includes(opts.optOut.trim())) out += `\n\n${opts.optOut.trim()}`;
  return out;
}

/** Opens Gmail's compose window, prefilled. It's just a link — nothing is sent by LeadFlow. */
export function gmailComposeUrl(to: string, subject: string, body: string) {
  const q = (s: string) => encodeURIComponent(s);
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${q(to)}&su=${q(subject)}&body=${q(body)}`;
}

export function mailtoUrl(to: string, subject: string, body: string) {
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Browsers/Gmail start truncating very long compose URLs. */
export const MAX_COMPOSE_URL = 7500;

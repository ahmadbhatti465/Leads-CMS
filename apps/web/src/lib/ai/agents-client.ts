import "server-only";
import type { Prisma } from "@leadflow/db";
import type { UsageEntry } from "./usage";

export type AgentTask = "research" | "audit" | "social" | "scripts" | "followup" | "classify";

export class AgentsError extends Error {
  constructor(
    message: string,
    public status = 502,
    public usage: UsageEntry[] = [],
  ) {
    super(message);
  }
}

export type AgentResponse<T = Record<string, unknown>> = {
  thread_id: string;
  status: "done" | "awaiting_review";
  result: T;
  usage: UsageEntry[];
  warnings: string[];
};

function agentsUrl(path: string) {
  const base = process.env.AGENTS_URL ?? "http://127.0.0.1:8000";
  return `${base.replace(/\/$/, "")}${path}`;
}

function headers() {
  const secret = process.env.AGENTS_INTERNAL_SECRET;
  if (!secret) throw new AgentsError("AGENTS_INTERNAL_SECRET isn't set in .env.", 500);
  return { "Content-Type": "application/json", "X-Internal-Secret": secret };
}

const OFFLINE = "The AI service isn't running. Start it with `npm run agents` (or `docker compose up agents`).";

async function post(path: string, body: unknown, timeoutMs: number): Promise<Response> {
  try {
    return await fetch(agentsUrl(path), {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof AgentsError) throw err;
    if (err instanceof Error && err.name === "TimeoutError") throw new AgentsError("The AI service took too long to respond.", 504);
    throw new AgentsError(OFFLINE, 503);
  }
}

/** True when the AI service answers its health check (background jobs wait instead of failing every lead). */
export async function agentsOnline(timeoutMs = 3000) {
  try {
    const res = await fetch(agentsUrl("/health"), { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

async function errorFrom(res: Response): Promise<AgentsError> {
  const body = (await res.json().catch(() => null)) as { error?: string; detail?: unknown; usage?: UsageEntry[] } | null;
  const message = body?.error ?? (typeof body?.detail === "string" ? body.detail : `AI service error (${res.status})`);
  return new AgentsError(message, res.status, body?.usage ?? []);
}

/** Calls an agent and waits for the full result. */
// Room for two providers at the AI service's 300 s per-call limit (a slow one, then its fallback).
export async function callAgent<T = Record<string, unknown>>(task: AgentTask, body: unknown, timeoutMs = 660_000) {
  const res = await post(`/${task}`, body, timeoutMs);
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()) as AgentResponse<T>;
}

export type AgentEvent =
  | { event: "progress"; data: { message: string } }
  | { event: "result"; data: AgentResponse }
  | { event: "error"; data: { error: string; usage: UsageEntry[] } };

/** Calls an agent with streaming and yields parsed SSE events (progress → result | error). */
export async function* streamAgent(task: AgentTask, body: unknown, timeoutMs = 660_000): AsyncGenerator<AgentEvent> {
  const res = await post(`/${task}?stream=1`, body, timeoutMs);
  if (!res.ok || !res.body) throw await errorFrom(res);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value.replace(/\r\n/g, "\n");
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        let event = "message";
        const data: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        }
        if (!data.length || !["progress", "result", "error"].includes(event)) continue; // pings, comments
        yield { event, data: JSON.parse(data.join("\n")) } as AgentEvent;
      }
    }
  } finally {
    // The consumer may stop early (error event, exception): close the connection to the agents service.
    await reader.cancel().catch(() => {});
  }
}

/** Shapes a lead row for the agents service. */
export function leadPayload(lead: {
  id: string;
  name: string;
  firstName: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  niche: string | null;
  city: string | null;
  country: string | null;
  problemFound: string | null;
  notes: string | null;
  socials?: { platform: string; url: string }[];
}) {
  return {
    id: lead.id,
    name: lead.name,
    first_name: lead.firstName,
    company: lead.company,
    email: lead.email,
    phone: lead.phone,
    website: lead.website,
    niche: lead.niche,
    city: lead.city,
    country: lead.country,
    problem_found: lead.problemFound,
    notes: lead.notes,
    socials: Object.fromEntries((lead.socials ?? []).map((s) => [s.platform.toLowerCase(), s.url])),
  };
}

export function profilePayload(s: {
  myName: string | null;
  businessName: string | null;
  services: string | null;
  offeredServices: string[];
  pastResults: string | null;
  portfolioLinks: string[];
  bookingLink: string | null;
  signature: string | null;
}) {
  return {
    my_name: s.myName,
    business_name: s.businessName,
    services: s.services,
    offered_services: s.offeredServices,
    past_results: s.pastResults,
    portfolio_links: s.portfolioLinks,
    booking_link: s.bookingLink,
    signature: s.signature,
  };
}

/** Compact audit data passed to the writing agents. */
export function auditDigest(audit: { url: string; problems: Prisma.JsonValue; hook: string | null; summary: string | null; lighthouseMobile: Prisma.JsonValue; lighthouseDesktop: Prisma.JsonValue; needs?: Prisma.JsonValue } | null) {
  if (!audit) return null;
  const scores = (lh: Prisma.JsonValue) => ((lh as { scores?: Record<string, number | null> } | null)?.scores ?? {}) as Record<string, number | null>;
  const m = scores(audit.lighthouseMobile);
  return {
    url: audit.url,
    problems: (audit.problems as unknown[]) ?? [],
    hook: audit.hook,
    summary: audit.summary,
    scores: {
      mobile_performance: m.performance ?? null,
      desktop_performance: scores(audit.lighthouseDesktop).performance ?? null,
      seo: m.seo ?? null,
    },
    needs: (audit.needs as unknown[] | null | undefined) ?? [],
  };
}

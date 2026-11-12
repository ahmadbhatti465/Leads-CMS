import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma, type Prisma, type ScriptKind } from "@leadflow/db";
import { loadSettings } from "@/lib/settings";
import { AgentsError, auditDigest, leadPayload, profilePayload, streamAgent, type AgentResponse, type AgentTask } from "./agents-client";
import { resolveProviders } from "./providers";
import { budgetWarning, logUsage } from "./usage";
import { decryptSecret } from "@/lib/crypto";
import { rescoreSoon } from "@/lib/rescore";
import { nextScriptVersion } from "@/lib/script-version";
import { latestPerPlatform, PLATFORM_LABEL, siteSocialIssues, socialLines, socialRunSchema } from "@/lib/social";
import { toDateInput } from "@/lib/time";

const DAY = 86_400_000;
const RESEARCH_TTL = 30 * DAY;
const AUDIT_TTL = 7 * DAY;

export const SCRIPT_REQUEST_KINDS = ["loom", "call", "email_sequence", "dm_instagram", "dm_linkedin", "dm_facebook"] as const;
const PRODUCES: Record<(typeof SCRIPT_REQUEST_KINDS)[number], ScriptKind[]> = {
  loom: ["LOOM"],
  call: ["CALL"],
  email_sequence: ["COLD_EMAIL", "FOLLOWUP_EMAIL"],
  dm_instagram: ["DM_INSTAGRAM"],
  dm_linkedin: ["DM_LINKEDIN"],
  dm_facebook: ["DM_FACEBOOK"],
};

export const runSchema = z.object({
  leadId: z.string().min(1),
  force: z.boolean().default(false),
  kinds: z.array(z.enum(SCRIPT_REQUEST_KINDS)).max(6).default([]),
  tone: z.enum(["friendly", "professional", "direct"]).default("friendly"),
  language: z.enum(["en", "ur", "roman_ur"]).default("en"),
  instructions: z.string().max(1000).optional(),
  runLighthouse: z.boolean().default(true),
  /** Worker triage: homepage checks only — no Lighthouse, no AI, 10 links. */
  quick: z.boolean().default(false),
  /** false = never call an LLM (automatic full audits without the user's OK to spend). */
  ai: z.boolean().default(true),
  social: socialRunSchema.optional(),
});
export type RunInput = z.infer<typeof runSchema>;
export type Send = (event: "progress" | "done" | "error", data: Record<string, unknown>) => void;

type ScriptOut = { kind: ScriptKind; title: string; subjects: string[]; body: string; data: Record<string, unknown>; sequence: number | null };

async function loadLead(userId: string, leadId: string) {
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, userId, deletedAt: null },
    include: { socials: { select: { platform: true, url: true } } },
  });
  if (!lead) throw new AgentsError("Lead not found", 404);
  return lead;
}

/** Streams an agent run, forwarding progress; throws AgentsError (with usage) on failure. */
async function collect(task: AgentTask, body: Record<string, unknown>, send: Send): Promise<AgentResponse> {
  let response: AgentResponse | null = null;
  try {
    for await (const ev of streamAgent(task, body)) {
      if (ev.event === "progress") send("progress", ev.data);
      else if (ev.event === "error") throw new AgentsError(ev.data.error, 502, ev.data.usage);
      else response = ev.data;
    }
  } catch (err) {
    throw err instanceof AgentsError ? err : new AgentsError("AI request failed");
  }
  if (!response) throw new AgentsError("The AI service ended without a result.");
  return response;
}

async function aiNote(leadId: string, outcome: string, meta: Prisma.InputJsonValue = {}) {
  await prisma.interaction.create({ data: { leadId, type: "AI_ACTION", direction: "NONE", outcome, meta } });
}

/** Runs an agent for one lead, streaming progress through `send`, and persists the result. */
export async function runLeadTask(userId: string, task: "research" | "audit" | "social" | "scripts", rawInput: z.input<typeof runSchema>, send: Send) {
  const input = runSchema.parse(rawInput); // fills defaults for callers like the worker and n8n routes
  const lead = await loadLead(userId, input.leadId);
  const settings = await loadSettings(userId);
  const warning = await budgetWarning(userId);
  if (warning) send("progress", { message: warning, warning: true });
  if (task === "social") return runSocial(userId, lead, settings, input, send);

  // ── Cache hits: don't pay for AI twice ──
  if (!input.force) {
    if (task === "research" && lead.research && lead.researchedAt && Date.now() - lead.researchedAt.getTime() < RESEARCH_TTL) {
      return send("done", { cached: true, research: lead.research });
    }
    if (task === "audit") {
      const recent = await prisma.audit.findFirst({
        // A quick triage result never stands in for a requested full audit.
        where: { leadId: lead.id, status: "DONE", createdAt: { gte: new Date(Date.now() - AUDIT_TTL) }, ...(input.quick ? {} : { depth: "full" }) },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (recent) return send("done", { cached: true, auditId: recent.id });
    }
  }

  const agent = task === "scripts" ? "script_writer" : task;
  const providers = input.ai && !input.quick ? await providersFor(userId, task, agent, send) : [];
  const base = { lead: leadPayload(lead), profile: profilePayload(settings), providers };
  const research = lead.research ?? null;

  let body: Record<string, unknown>;
  let auditId: string | null = null;
  let inputHash: string | null = null;

  if (task === "research") {
    body = base;
  } else if (task === "audit") {
    if (!lead.website) throw new AgentsError("This lead has no website to audit.", 400);
    auditId = (await prisma.audit.create({ data: { leadId: lead.id, url: lead.website, status: "RUNNING", depth: input.quick ? "quick" : "full" } })).id;
    body = input.quick
      ? { ...base, url: lead.website, run_lighthouse: false, max_links: 10, research }
      : { ...base, url: lead.website, run_lighthouse: input.runLighthouse, research };
  } else {
    if (!input.kinds.length) throw new AgentsError("Pick at least one script type.", 400);
    const latestAudit = await prisma.audit.findFirst({ where: { leadId: lead.id, status: "DONE" }, orderBy: { createdAt: "desc" } });
    const { social, socialIds } = await socialContext(lead.id, latestAudit?.raw, lead.socials);
    inputHash = createHash("sha256")
      .update(
        JSON.stringify({
          kinds: [...input.kinds].sort(),
          tone: input.tone,
          language: input.language,
          instructions: input.instructions ?? "",
          lead: [lead.name, lead.company, lead.website, lead.problemFound, lead.niche],
          researchedAt: lead.researchedAt?.toISOString(),
          auditId: latestAudit?.id,
          socialIds,
          profile: [settings.myName, settings.services, settings.pastResults, settings.bookingLink],
        }),
      )
      .digest("hex")
      .slice(0, 32);
    if (!input.force) {
      const existing = await prisma.script.findMany({ where: { leadId: lead.id, inputHash }, select: { kind: true } });
      const have = new Set(existing.map((s) => s.kind));
      if (input.kinds.every((k) => PRODUCES[k].every((kind) => have.has(kind)))) {
        return send("done", { cached: true, scripts: existing.length });
      }
    }
    body = {
      ...base,
      kinds: input.kinds,
      tone: input.tone,
      language: input.language,
      instructions: input.instructions,
      research,
      audit: auditDigest(latestAudit),
      social,
    };
  }

  let response: AgentResponse;
  try {
    response = await collect(task, body, send);
  } catch (err) {
    const e = err instanceof AgentsError ? err : new AgentsError("AI request failed");
    await logUsage(userId, lead.id, e.usage);
    if (auditId) await prisma.audit.update({ where: { id: auditId }, data: { status: "FAILED", error: e.message } });
    throw e;
  }

  await logUsage(userId, lead.id, response.usage);
  const result = response.result as Record<string, unknown>;
  const model = response.usage.find((u) => u.ok);

  if (task === "research") {
    await prisma.lead.update({ where: { id: lead.id }, data: { research: result.research as Prisma.InputJsonValue, researchedAt: new Date() } });
    await aiNote(lead.id, "Website researched");
    return send("done", { cached: false, research: result.research, warnings: response.warnings });
  }

  if (task === "audit") {
    const problems = (result.problems ?? []) as { title: string; detail: string }[];
    await prisma.audit.update({
      where: { id: auditId! },
      data: {
        url: (result.url as string) ?? lead.website!,
        status: result.error ? "FAILED" : "DONE",
        error: (result.error as string) ?? null,
        raw: result.raw as Prisma.InputJsonValue,
        lighthouseMobile: (result.lighthouse_mobile ?? undefined) as Prisma.InputJsonValue | undefined,
        lighthouseDesktop: (result.lighthouse_desktop ?? undefined) as Prisma.InputJsonValue | undefined,
        problems: problems as Prisma.InputJsonValue,
        summary: result.summary as string,
        hook: (result.hook as string) ?? null,
        severity: result.severity as number,
        needs: (result.needs ?? undefined) as Prisma.InputJsonValue | undefined,
        fit: (result.fit ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
    // Fill "Problem found" automatically if the user hasn't written one.
    if (!lead.problemFound && problems.length) {
      await prisma.lead.update({
        where: { id: lead.id },
        data: { problemFound: problems.slice(0, 3).map((p) => `${p.title}: ${p.detail}`).join("\n") },
      });
    }
    rescoreSoon([lead.id]);
    await aiNote(lead.id, `${input.quick ? "Quick website check" : "Website audited"} —${problems.length} problem${problems.length === 1 ? "" : "s"} found`, { auditId });
    return send("done", { cached: false, auditId, warnings: response.warnings });
  }

  // scripts
  if (result.research) {
    await prisma.lead.update({ where: { id: lead.id }, data: { research: result.research as Prisma.InputJsonValue, researchedAt: new Date() } });
  }
  const scripts = (result.scripts ?? []) as ScriptOut[];
  await prisma.$transaction(async (tx) => {
    for (const s of scripts) {
      await tx.script.create({
        data: {
          leadId: lead.id,
          kind: s.kind,
          version: await nextScriptVersion(tx, lead.id, s.kind, s.sequence),
          tone: input.tone,
          language: input.language,
          title: s.title,
          sequence: s.sequence,
          content: { subjects: s.subjects, body: s.body, data: s.data } as Prisma.InputJsonValue,
          provider: model?.provider,
          model: model?.model,
          inputHash,
        },
      });
    }
  });
  await aiNote(lead.id, `Generated ${scripts.length} script${scripts.length === 1 ? "" : "s"}`, { kinds: input.kinds });
  return send("done", { cached: false, scripts: scripts.length, warnings: response.warnings });
}

/** Keys for the agent. With the budget hard stop reached, audits still run their free checks without AI. */
async function providersFor(userId: string, task: string, agent: Parameters<typeof resolveProviders>[1], send: Send) {
  try {
    return await resolveProviders(userId, agent);
  } catch (err) {
    if (task === "audit" && err instanceof AgentsError && err.status === 402) {
      send("progress", { message: `${err.message} Running the free checks only.`, warning: true });
      return [];
    }
    throw err;
  }
}

/** Social findings for the AI writers: latest audit per platform + website-derived checks. */
export async function socialContext(leadId: string, auditRaw: Prisma.JsonValue | undefined, socials: { platform: string }[]) {
  const audits = await prisma.socialAudit.findMany({
    where: { leadId },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: { id: true, platform: true, score: true, issues: true, createdAt: true },
  });
  const latest = latestPerPlatform(audits);
  const site = siteSocialIssues(auditRaw as Record<string, unknown> | null | undefined, socials);
  return { social: socialLines(latest, site), socialIds: latest.map((a) => a.id) };
}

type LoadedLead = Awaited<ReturnType<typeof loadLead>>;

/** Audits one social profile: YouTube data, or what the user pasted/typed (never scraped). */
async function runSocial(userId: string, lead: LoadedLead, settings: Awaited<ReturnType<typeof loadSettings>>, input: RunInput, send: Send) {
  const s = input.social;
  if (!s) throw new AgentsError("Pick a platform and add what you saw on the profile.", 400);
  const url = s.url ?? lead.socials.find((x) => x.platform === s.platform)?.url ?? null;
  const assisted = !!(s.text?.trim() || s.image);
  const body = {
    lead: leadPayload(lead),
    profile: profilePayload(settings),
    providers: assisted ? await resolveProviders(userId, "social") : [],
    platform: s.platform.toLowerCase(),
    url,
    text: s.text?.trim() || null,
    image: s.image ?? null,
    manual: s.manual ?? null,
    youtube_api_key: s.platform === "YOUTUBE" && settings.youtubeApiKeyEnc ? decryptSecret(settings.youtubeApiKeyEnc) : null,
    today: toDateInput(new Date(), settings.timezone),
  };

  let response: AgentResponse;
  try {
    response = await collect("social", body, send);
  } catch (err) {
    await logUsage(userId, lead.id, (err as AgentsError).usage);
    throw err;
  }
  await logUsage(userId, lead.id, response.usage);
  const r = response.result as { url: string | null; source: string; metrics: object; issues: unknown[]; score: number; summary: string | null; hook: string | null };
  const audit = await prisma.socialAudit.create({
    data: {
      leadId: lead.id,
      platform: s.platform,
      url: r.url ?? url,
      source: r.source,
      metrics: r.metrics as Prisma.InputJsonValue,
      issues: r.issues as Prisma.InputJsonValue,
      score: r.score,
      summary: r.summary,
      hook: r.hook,
    },
  });
  // Keep a profile link the user audited but hadn't saved on the lead yet.
  if (s.url && !lead.socials.some((x) => x.platform === s.platform)) {
    await prisma.leadSocial.create({ data: { leadId: lead.id, platform: s.platform, url: s.url } });
  }
  rescoreSoon([lead.id]);
  await aiNote(lead.id, `${PLATFORM_LABEL[s.platform]} audited — ${r.issues.length} issue${r.issues.length === 1 ? "" : "s"} found`, { socialAuditId: audit.id });
  send("done", { cached: false, socialAuditId: audit.id, warnings: response.warnings });
}

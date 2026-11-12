import "server-only";
import { prisma } from "@leadflow/db";
import { notify } from "@/lib/notify";
import { loadSettings } from "@/lib/settings";
import { AgentsError } from "./agents-client";

export type UsageEntry = {
  agent: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  ok: boolean;
  error?: string | null;
};

function startOfMonth(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function monthSpend(userId: string): Promise<number> {
  const agg = await prisma.aiUsageLog.aggregate({ where: { userId, createdAt: { gte: startOfMonth() } }, _sum: { costUsd: true } });
  return Number(agg._sum.costUsd ?? 0);
}

/** Records every AI call (including failed attempts) and warns once per month when the budget is passed. */
export async function logUsage(userId: string, leadId: string | null, usage: UsageEntry[], cached = false) {
  if (!usage.length) return;
  await prisma.aiUsageLog.createMany({
    data: usage.map((u) => ({
      userId,
      leadId,
      agent: u.agent,
      provider: u.provider,
      model: u.model,
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      costUsd: u.cost_usd,
      ok: u.ok,
      error: u.error ?? null,
      cached,
    })),
  });

  const settings = await loadSettings(userId);
  if (!settings.monthlyBudgetUsd) return;
  const budget = Number(settings.monthlyBudgetUsd);
  const spent = await monthSpend(userId);
  if (spent < budget) return;
  const already = await prisma.notification.findFirst({ where: { userId, type: "budget", createdAt: { gte: startOfMonth() } } });
  if (!already) {
    // Through notify() so the warning also reaches push / Telegram per the user's preferences.
    await notify(userId, {
      type: "budget",
      title: "AI budget reached",
      body: `Estimated AI spend this month is $${spent.toFixed(2)} (budget $${budget.toFixed(2)}).`,
      link: "/ai-usage",
    });
  }
}

/**
 * With "Stop AI at the budget" on (Settings → AI), refuses new AI calls once this month's estimated spend
 * reaches the budget. Free work (website checks, templates) is unaffected.
 */
export async function assertWithinBudget(userId: string) {
  const settings = await loadSettings(userId);
  if (!settings.budgetHardStop || !settings.monthlyBudgetUsd) return;
  const budget = Number(settings.monthlyBudgetUsd);
  const spent = await monthSpend(userId);
  if (spent >= budget) {
    throw new AgentsError(
      `Monthly AI budget reached ($${spent.toFixed(2)} of $${budget.toFixed(2)}). AI is paused until next month — raise the budget or turn off "Stop AI at the budget" in Settings → AI.`,
      402,
    );
  }
}

/** Returns a warning string if this month's spend is over budget (AI still runs unless the hard stop is on). */
export async function budgetWarning(userId: string): Promise<string | null> {
  const settings = await loadSettings(userId);
  if (!settings.monthlyBudgetUsd) return null;
  const spent = await monthSpend(userId);
  const budget = Number(settings.monthlyBudgetUsd);
  return spent >= budget ? `You've passed your monthly AI budget ($${spent.toFixed(2)} of $${budget.toFixed(2)}).` : null;
}
